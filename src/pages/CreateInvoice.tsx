import React, { useContext, useState, useMemo } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  Pressable,
  ActivityIndicator,
  Alert,
  Modal,
  KeyboardAvoidingView,
} from "react-native";
import { useRouter } from "expo-router";
import { MaterialIcons } from "@expo/vector-icons";
import { OrderContext } from "../context/OrderContext";
import { CustomerContext } from "../context/CustomerContext";
import { ItemContext } from "../context/ItemContext";
import { DeliveryPartnerContext } from "../context/DeliveryPartnerContext";
import { CollectorContext } from "../context/CollectorContext";
import { WorkerContext } from "../context/WorkerContext";
import { RawMaterialSupplierContext } from "../context/RawMaterialSupplierContext";
import { addDoc, collection, doc, getDoc, updateDoc } from "firebase/firestore";
import { db } from "../config/firebase";
import AnimatedPage from "../components/AnimatedPage";
import ContactsModal from "../components/ContactsModal";
import EasyCalendarModal from "../components/EasyCalendarModal";
import BackButton from "../components/BackButton";
import { useTheme } from "../context/ThemeContext";
import { UserContext } from "../context/UserContext";
import { useResponsive } from "../../utils/responsive";
import { TransactionShareBottomSheet } from "../components/sharing/TransactionShareBottomSheet";
import { adaptToTransactionData } from "../utils/transactionAdapter";
import { TransactionData } from "../types/sharing";
import { getMarkingConfig, normalizeMarkings, useCustomMarkings } from "../utils/markingUtils";
import { createEntityClaimRegistry } from "../utils/entityDeduplication";

const PAYMENT_METHOD_OPTIONS = [
  { key: "Cash", icon: "payments" },
  { key: "UPI", icon: "phone-android" },
  { key: "Bank Transfer", icon: "account-balance" },
  { key: "Cheque", icon: "offline-pin" },
  { key: "Other", icon: "more-horiz" },
] as const;

type PaymentSplitRow = {
  id: string;
  method: string;
  amount: string;
};

export default function CreateInvoice() {
  const { theme } = useTheme();
  const { kavBehavior, scrollBottomPadding } = useResponsive();
  const { colors } = theme;
  const styles = useMemo(() => getStyles(theme), [theme]);
  const router = useRouter();
  const [orderDate, setOrderDate] = useState<Date>(new Date());
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);

  const isSameDay = (d1: Date, d2: Date) =>
    d1.getFullYear() === d2.getFullYear() &&
    d1.getMonth() === d2.getMonth() &&
    d1.getDate() === d2.getDate();

  const getYestDate = () => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return d;
  };

  const getTomDate = () => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return d;
  };



  const { orders, addOrder, addUnavailableOrder } = useContext(OrderContext) as any;
  const { customers, updateCustomerDetails } = useContext(CustomerContext) as any;
  const { allPresets: allMarkingPresets, addCustomMarking, removeCustomMarking } = useCustomMarkings(customers);
  const { items } = useContext(ItemContext) as any;
  const { partners } = useContext(DeliveryPartnerContext) as any;
  const { collectors } = useContext(CollectorContext) as any;
  const { workers } = useContext(WorkerContext) as any;
  const { suppliers } = useContext(RawMaterialSupplierContext) as any;
  const { profile: userProfile } = useContext(UserContext) as any;

  const [shareBottomSheetVisible, setShareBottomSheetVisible] = useState(false);
  const [sharingTransactionData, setSharingTransactionData] = useState<TransactionData | null>(null);

  // Sorted delivery partners: Star (preferred) partners second right after No Delivery
  const sortedDeliveryPartners = useMemo(() => {
    return [...(partners || [])].sort((a: any, b: any) => {
      const aFav = !!a.isFavorite;
      const bFav = !!b.isFavorite;
      if (aFav && !bFav) return -1;
      if (!aFav && bFav) return 1;
      return (a.name || "").localeCompare(b.name || "");
    });
  }, [partners]);

  // Selected customer states
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [collectorId, setCollectorId] = useState("");
  const [customerSearch, setCustomerSearch] = useState("");
  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false);

  // Mark Profile Category modal states
  const [isMarkingModalOpen, setIsMarkingModalOpen] = useState(false);
  const [selectedMarkings, setSelectedMarkings] = useState<string[]>([]);
  const [customMarkingInput, setCustomMarkingInput] = useState("");
  const [isSavingMarkings, setIsSavingMarkings] = useState(false);

  // Unavailable to Deliver Order states
  const [isUnavailableToDeliver, setIsUnavailableToDeliver] = useState(false);
  const [unavailableReason, setUnavailableReason] = useState("");
  const [isUnavailableReasonModalOpen, setIsUnavailableReasonModalOpen] = useState(false);
  const [unavailableReasonDraft, setUnavailableReasonDraft] = useState("");

  // Selected shifting worker states
  const [loadingWorkerId, setLoadingWorkerId] = useState("");
  const [unloadingWorkerId, setUnloadingWorkerId] = useState("");
  const [isLoadingCustomized, setIsLoadingCustomized] = useState(false);
  const [customLoadingChargeInput, setCustomLoadingChargeInput] = useState("0");
  const [isUnloadingCustomized, setIsUnloadingCustomized] = useState(false);
  const [customUnloadingChargeInput, setCustomUnloadingChargeInput] = useState("0");

  // New customer states (when adding a customer manually or via contacts)
  const [isNewCustomer, setIsNewCustomer] = useState(false);
  const [newCustomerName, setNewCustomerName] = useState("");
  const [newCustomerPhones, setNewCustomerPhones] = useState<string[]>([""]);
  const [newCustomerAddress, setNewCustomerAddress] = useState("");
  const [newCustomerNotes, setNewCustomerNotes] = useState("");

  // Contacts modal state
  const [contactsVisible, setContactsVisible] = useState(false);

  // Selected item states
  const [selectedItemId, setSelectedItemId] = useState("");
  const [selectedItemName, setSelectedItemName] = useState("");
  const [quantity, setQuantity] = useState("");
  const [rate, setRate] = useState("0");
  const [paidAmount, setPaidAmount] = useState("0");
  const [paymentMethod, setPaymentMethod] = useState<string>("Cash");
  const [isSplitPayment, setIsSplitPayment] = useState(false);
  const [paymentSplits, setPaymentSplits] = useState<PaymentSplitRow[]>([]);
  const [deliveryPartnerId, setDeliveryPartnerId] = useState("");
  const [shipmentDistance, setShipmentDistance] = useState("0");
  const [shipmentChargeInput, setShipmentChargeInput] = useState("0");
  const [extraAmount, setExtraAmount] = useState("0");
  const [extraAmountDescription, setExtraAmountDescription] = useState("");
  const [showExtraDesc, setShowExtraDesc] = useState(false);
  const [discount, setDiscount] = useState("0");
  const [discountType, setDiscountType] = useState<"amount" | "percent" | "per_brick">("amount");

  // Bill notes / description state (Section 7)
  const [billDescription, setBillDescription] = useState("");

  // List of items added to the current bill/invoice
  const [addedItems, setAddedItems] = useState<any[]>([]);
  const [editingItemIndex, setEditingItemIndex] = useState<number | null>(null);

  const [saving, setSaving] = useState(false);

  // Helper: calculated current total quantity across all items
  const currentTotalQuantity = addedItems.length > 0
    ? addedItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0)
    : (selectedItemId ? (Number(quantity) || 0) : 0);

  // State variables for custom shipment rate configurations
  const [customRateType, setCustomRateType] = useState<string>("fixed amount");
  const [customRate, setCustomRate] = useState<string>("0");
  const [customMinRate, setCustomMinRate] = useState<string>("0");

  // Delivery Partner Loading & Unloading states
  const [loadingByDeliveryPartner, setLoadingByDeliveryPartner] = useState(false);
  const [customPartnerLoadingRate, setCustomPartnerLoadingRate] = useState("0");
  const [customPartnerLoadingRateType, setCustomPartnerLoadingRateType] = useState("per brick");

  const [unloadingByDeliveryPartner, setUnloadingByDeliveryPartner] = useState(false);
  const [customPartnerUnloadingRate, setCustomPartnerUnloadingRate] = useState("0");
  const [customPartnerUnloadingRateType, setCustomPartnerUnloadingRateType] = useState("per brick");

  // Sync custom rate states with the selected partner's default settings
  React.useEffect(() => {
    const partner = partners.find((p: any) => p.id === deliveryPartnerId);
    if (partner) {
      setCustomRateType(partner.deliveryRateType || "fixed amount");
      setCustomRate(String(partner.deliveryRate || 0));
      setCustomMinRate(String(partner.minimumRate || 0));

      if (partner.hasLoading) {
        setCustomPartnerLoadingRate(String(partner.loadingRate || 0));
        setCustomPartnerLoadingRateType(partner.loadingRateType || "per brick");
        setLoadingByDeliveryPartner(true);
      } else {
        setLoadingByDeliveryPartner(false);
      }
      if (partner.hasUnloading) {
        setCustomPartnerUnloadingRate(String(partner.unloadingRate || 0));
        setCustomPartnerUnloadingRateType(partner.unloadingRateType || "per brick");
        setUnloadingByDeliveryPartner(true);
      } else {
        setUnloadingByDeliveryPartner(false);
      }
    } else {
      setCustomRateType("fixed amount");
      setCustomRate("0");
      setCustomMinRate("0");
      setLoadingByDeliveryPartner(false);
      setUnloadingByDeliveryPartner(false);
    }
  }, [deliveryPartnerId, partners]);

  // Auto-calculate shipment charge based on (potentially customized) rate rules
  React.useEffect(() => {
    if (!deliveryPartnerId) {
      setShipmentChargeInput("0");
      return;
    }
    const rateType = customRateType;
    const rateVal = parseFloat(customRate) || 0;
    const minRateVal = parseFloat(customMinRate) || 0;

    let calculatedCharge = 0;
    if (rateType === "kilometre") {
      const dist = parseFloat(shipmentDistance) || 0;
      calculatedCharge = Math.max(dist * rateVal, minRateVal);
    } else if (rateType === "per brick") {
      calculatedCharge = Math.max(currentTotalQuantity * rateVal, minRateVal);
    } else {
      // fixed amount
      calculatedCharge = Math.max(rateVal, minRateVal);
    }

    setShipmentChargeInput(String(calculatedCharge));
  }, [deliveryPartnerId, customRateType, customRate, customMinRate, shipmentDistance, currentTotalQuantity]);

  // Combine Customers, Workers, Suppliers, and Delivery Partners into a unified selection list
  const allUnifiedCustomers = useMemo(() => {
    const result: any[] = [];
    const { isClaimed, claimItem } = createEntityClaimRegistry();

    // 1. Process Workers
    (workers || []).forEach((w: any) => {
      if (isClaimed(w)) return;
      claimItem(w);
      const phone = w.phone || w.mobile || w.contactNumber || w.phoneNumber || w.mobileNumber || "";
      const pending = w.totalPending !== undefined
        ? Number(w.totalPending)
        : (Number(w.totalWages || 0) - Number(w.totalPaid || 0));
      result.push({
        id: w.id,
        name: `${w.name} (Worker)`,
        phone,
        address: w.address || w.role || "Worker",
        customerType: "worker",
        displayName: `${w.name} (Worker)`,
        subText: `Worker • ${phone || w.role || "Staff"}${pending !== 0 ? ` • Due: ₹${pending}` : ""}`,
        totalPending: pending,
        balance: pending,
        profileMarkings: w.profileMarkings,
        markingProfile: w.markingProfile,
      });
    });

    // 2. Process Suppliers
    (suppliers || []).forEach((s: any) => {
      if (isClaimed(s)) return;
      claimItem(s);
      const phone = s.phone || s.contactNumber || s.mobile || s.phoneNumber || s.supplierPhone || "";
      const bal = Number(s.balance || 0);
      result.push({
        id: s.id,
        name: `${s.name || s.supplierName} (Supplier)`,
        phone,
        address: s.address || "Supplier",
        customerType: "supplier",
        displayName: `${s.name || s.supplierName} (Supplier)`,
        subText: `Supplier • ${phone || s.materialType || "Raw Material"}${bal !== 0 ? ` • Due: ₹${bal}` : ""}`,
        totalPending: bal,
        balance: bal,
        profileMarkings: s.profileMarkings,
        markingProfile: s.markingProfile,
      });
    });

    // 3. Process Delivery Partners
    (partners || []).forEach((p: any) => {
      if (isClaimed(p)) return;
      claimItem(p);
      const phone = p.phone || p.mobile || p.contactNumber || p.phoneNumber || p.driverPhone || "";
      const pending = Number(p.totalPending || 0);
      result.push({
        id: p.id,
        name: `${p.name} (Delivery Partner)`,
        phone,
        address: p.vehicleNumber || "Delivery Partner",
        customerType: "delivery_partner",
        displayName: `${p.name} (Delivery Partner)`,
        subText: `Delivery Partner • ${phone || p.vehicleType || "Partner"}${pending !== 0 ? ` • Due: ₹${pending}` : ""}`,
        totalPending: pending,
        balance: pending,
        profileMarkings: p.profileMarkings,
        markingProfile: p.markingProfile,
      });
    });

    // 4. Process Customers (skipping duplicates)
    (customers || []).forEach((c: any) => {
      if (isClaimed(c)) return;
      claimItem(c);
      const pending = c.totalPending !== undefined
        ? Number(c.totalPending)
        : (c.balance !== undefined ? Number(c.balance) : Number(c.pendingAmount || 0));
      result.push({
        ...c,
        customerType: "customer",
        displayName: c.name,
        subText: c.phone || "Customer",
        totalPending: pending,
        balance: pending,
      });
    });

    return result;
  }, [customers, workers, suppliers, partners]);

  // Filter customers based on search query
  const filteredCustomers = allUnifiedCustomers.filter((c: any) => {
    const q = customerSearch.toLowerCase();
    return (
      (c.displayName || c.name || "").toLowerCase().includes(q) ||
      (c.phone || "").toLowerCase().includes(q) ||
      (Array.isArray(c.phoneNumbers) &&
        c.phoneNumbers.some((p: string) => (p || "").toLowerCase().includes(q)))
    );
  });

  const selectedCustomerEntity = useMemo(
    () => allUnifiedCustomers.find((c: any) => c.id === selectedCustomerId),
    [allUnifiedCustomers, selectedCustomerId]
  );

  const selectedCustomerMarkings = useMemo(
    () => (selectedCustomerEntity ? normalizeMarkings(selectedCustomerEntity) : []),
    [selectedCustomerEntity]
  );

  // Latest previous selling rate for the selected existing customer and product
  const customerPreviousProductRate = useMemo(() => {
    if (isNewCustomer || !selectedCustomerId || !selectedItemId) return null;

    const candidateCustomerIds = new Set<string>([
      selectedCustomerId,
      `partner_${selectedCustomerId}`,
      `dp_${selectedCustomerId}`,
    ]);

    const selectedPhoneDigits = String(selectedCustomerEntity?.phone || "")
      .replace(/[^\d]/g, "")
      .slice(-10);
    const cleanSelectedName = String(
      selectedCustomerEntity?.displayName || selectedCustomerEntity?.name || ""
    )
      .replace(/\s*\((Worker|Supplier|Delivery Partner)\)\s*$/i, "")
      .trim()
      .toLowerCase();

    (customers || []).forEach((c: any) => {
      if (!c?.id) return;
      const cPhone = String(c.phone || "").replace(/[^\d]/g, "").slice(-10);
      const cName = String(c.name || "").trim().toLowerCase();
      if (
        (selectedPhoneDigits.length >= 10 && cPhone === selectedPhoneDigits) ||
        (cleanSelectedName && cName === cleanSelectedName)
      ) {
        candidateCustomerIds.add(c.id);
      }
    });

    const targetItemName = String(selectedItemName || "").trim().toLowerCase();
    const getOrderTime = (o: any): number => {
      const raw = o?.createdAt || o?.date || o?.updatedAt;
      if (!raw) return 0;
      if (raw instanceof Date) return raw.getTime();
      if (typeof raw?.toDate === "function") return raw.toDate().getTime();
      if (typeof raw?.seconds === "number") return raw.seconds * 1000;
      const parsed = new Date(raw).getTime();
      return isNaN(parsed) ? 0 : parsed;
    };

    const matchingOrders = (orders || [])
      .filter((o: any) => {
        if (!o || o.status === "cancelled") return false;
        const oid = String(o.customerId || "");
        if (oid && candidateCustomerIds.has(oid)) return true;
        const oPhone = String(o.customerPhone || o.phone || "")
          .replace(/[^\d]/g, "")
          .slice(-10);
        if (selectedPhoneDigits.length >= 10 && oPhone === selectedPhoneDigits) return true;
        return false;
      })
      .sort((a: any, b: any) => getOrderTime(b) - getOrderTime(a));

    for (const ord of matchingOrders) {
      if (Array.isArray(ord.items) && ord.items.length > 0) {
        const matchedItem = ord.items.find(
          (itm: any) =>
            itm?.itemId === selectedItemId ||
            (targetItemName &&
              String(itm?.itemName || "").trim().toLowerCase() === targetItemName)
        );
        if (matchedItem) {
          const prevRate = Number(
            matchedItem.rate ?? matchedItem.sellingRate ?? matchedItem.price
          );
          if (!isNaN(prevRate) && prevRate >= 0) {
            return { rate: prevRate };
          }
        }
      } else if (
        ord.itemId === selectedItemId ||
        (targetItemName &&
          String(ord.itemName || "").trim().toLowerCase() === targetItemName)
      ) {
        const prevRate = Number(ord.rate ?? ord.sellingRate ?? ord.price);
        if (!isNaN(prevRate) && prevRate >= 0) {
          return { rate: prevRate };
        }
      }
    }

    return null;
  }, [
    isNewCustomer,
    selectedCustomerId,
    selectedCustomerEntity,
    selectedItemId,
    selectedItemName,
    customers,
    orders,
  ]);

  const handleOpenMarkingModal = () => {
    if (!selectedCustomerId || !selectedCustomerEntity) {
      Alert.alert("Select a Customer", "Please select a customer from the search bar first.");
      return;
    }
    setSelectedMarkings(normalizeMarkings(selectedCustomerEntity));
    setCustomMarkingInput("");
    setIsMarkingModalOpen(true);
  };

  const handleToggleMarking = (tag: string) => {
    setSelectedMarkings((prev) => {
      const exists = prev.some((t) => t.toLowerCase() === tag.toLowerCase());
      if (exists) {
        return prev.filter((t) => t.toLowerCase() !== tag.toLowerCase());
      }
      return [...prev, tag];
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
    if (!selectedCustomerId) return;
    setIsSavingMarkings(true);
    try {
      const success = await updateCustomerDetails(selectedCustomerId, {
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

  const handleOpenUnavailableModal = () => {
    setUnavailableReasonDraft(unavailableReason);
    setIsUnavailableReasonModalOpen(true);
  };

  const handleConfirmUnavailableReason = () => {
    const trimmed = unavailableReasonDraft.trim();
    if (!trimmed) {
      Alert.alert("Reason Required", "Please write a reason why this order is unavailable to deliver.");
      return;
    }
    setUnavailableReason(trimmed);
    setIsUnavailableToDeliver(true);
    setIsUnavailableReasonModalOpen(false);
  };

  const handleClearUnavailableReason = () => {
    setIsUnavailableToDeliver(false);
    setUnavailableReason("");
    setUnavailableReasonDraft("");
    setIsUnavailableReasonModalOpen(false);
  };

  // Sort items to show Finished Products first (itemType !== "raw_material"), sorted alphabetically within categories
  const sortedItems = [...(items || [])]
    .sort((a: any, b: any) => {
      const aIsProduct = a.itemType !== "raw_material";
      const bIsProduct = b.itemType !== "raw_material";
      if (aIsProduct && !bIsProduct) return -1;
      if (!aIsProduct && bIsProduct) return 1;
      return (a.itemName || "").localeCompare(b.itemName || "");
    });

  const handleSelectCustomer = (customer: any) => {
    setSelectedCustomerId(customer.id);
    setCustomerSearch(customer.name);
    setShowCustomerDropdown(false);
    setIsNewCustomer(false);
    if (customer.collectorId) {
      setCollectorId(customer.collectorId);
    } else {
      setCollectorId("");
    }

    // Auto-fill special customer rates if an item is already selected
    if (selectedItemId) {
      const item = items.find((i: any) => i.id === selectedItemId);
      if (item) {
        let selectedRate = item.sellingRate || item.sellingPrice || 0;
        if (item.specialRates && item.specialRates[customer.id] !== undefined) {
          selectedRate = item.specialRates[customer.id];
        }
        setRate(String(selectedRate));
      }
    }
  };

  const handleImportContact = (contact: { name: string; phone: string }) => {
    setIsNewCustomer(true);
    setSelectedCustomerId("");
    setCustomerSearch(""); // Clear search to avoid confusion
    setNewCustomerName(contact.name);
    setNewCustomerPhones([contact.phone || ""]);
  };

  const handleSelectItem = (itemId: string) => {
    const item = items.find((i: any) => i.id === itemId);
    if (item) {
      setSelectedItemId(itemId);
      setSelectedItemName(item.itemName);
      
      let selectedRate = item.sellingRate || item.sellingPrice || 0;
      if (selectedCustomerId && item.specialRates && item.specialRates[selectedCustomerId] !== undefined) {
        selectedRate = item.specialRates[selectedCustomerId];
      }
      setRate(String(selectedRate));
    }
  };

  const handleAddItem = () => {
    if (!selectedItemId) {
      Alert.alert("Error", "Please select a product first.");
      return;
    }
    const qtyNum = Number(quantity);
    if (isNaN(qtyNum) || qtyNum <= 0) {
      Alert.alert("Error", "Quantity must be a positive number.");
      return;
    }
    const rateNum = Number(rate);
    if (isNaN(rateNum) || rateNum < 0) {
      Alert.alert("Error", "Selling rate must be a valid number.");
      return;
    }

    const selectedItem = items.find((i: any) => i.id === selectedItemId);
    if (!selectedItem) return;

    // Check available stock
    const availableStock = selectedItem.openingStock !== undefined ? selectedItem.openingStock : (selectedItem.stock || 0);

    if (editingItemIndex !== null) {
      // Updating an existing item in addedItems list
      const existingOtherQty = addedItems
        .filter((_, i) => i !== editingItemIndex && addedItems[i].itemId === selectedItemId)
        .reduce((sum, item) => sum + Number(item.quantity || 0), 0);

      if (existingOtherQty + qtyNum > Number(availableStock)) {
        Alert.alert("Low Stock", `Only ${availableStock} units available in inventory.`);
        return;
      }

      const updated = [...addedItems];
      updated[editingItemIndex] = {
        ...updated[editingItemIndex],
        itemId: selectedItemId,
        itemName: selectedItemName,
        quantity: qtyNum,
        rate: rateNum,
        rateType: selectedItem.rateType || "piece",
        grossTotal: qtyNum * rateNum,
      };
      setAddedItems(updated);
      setEditingItemIndex(null);
    } else {
      // Total quantity of this item already added
      const existingQty = addedItems
        .filter((item) => item.itemId === selectedItemId)
        .reduce((sum, item) => sum + Number(item.quantity || 0), 0);

      if (existingQty + qtyNum > Number(availableStock)) {
        Alert.alert("Low Stock", `Only ${availableStock} units available in inventory. You already added ${existingQty} to this bill.`);
        return;
      }

      // Check if item already exists in the list to merge, or add as a separate row
      const existingItemIndex = addedItems.findIndex(
        (item) => item.itemId === selectedItemId && item.rate === rateNum
      );

      if (existingItemIndex > -1) {
        const updatedItems = [...addedItems];
        updatedItems[existingItemIndex].quantity += qtyNum;
        updatedItems[existingItemIndex].grossTotal = updatedItems[existingItemIndex].quantity * rateNum;
        setAddedItems(updatedItems);
      } else {
        const newItem = {
          itemId: selectedItemId,
          itemName: selectedItemName,
          quantity: qtyNum,
          rate: rateNum,
          rateType: selectedItem.rateType || "piece",
          grossTotal: qtyNum * rateNum,
        };
        setAddedItems([...addedItems, newItem]);
      }
    }

    // Reset item selection inputs
    setSelectedItemId("");
    setSelectedItemName("");
    setQuantity("");
    setRate("0");
  };

  const handleEditItemInForm = (index: number) => {
    const item = addedItems[index];
    if (!item) return;
    setSelectedItemId(item.itemId);
    setSelectedItemName(item.itemName);
    setQuantity(String(item.quantity));
    setRate(String(item.rate));
    setEditingItemIndex(index);
  };

  const handleCancelEditItem = () => {
    setEditingItemIndex(null);
    setSelectedItemId("");
    setSelectedItemName("");
    setQuantity("");
    setRate("0");
  };

  const handleRemoveItem = (index: number) => {
    if (editingItemIndex === index) {
      handleCancelEditItem();
    } else if (editingItemIndex !== null && editingItemIndex > index) {
      setEditingItemIndex(editingItemIndex - 1);
    }
    const updatedItems = addedItems.filter((_, i) => i !== index);
    setAddedItems(updatedItems);
  };

  // Calculations
  const grossProductTotal = addedItems.length > 0
    ? addedItems.reduce((sum, item) => sum + (item.grossTotal || 0), 0)
    : (selectedItemId ? (Number(quantity) * Number(rate)) : 0);

  const selectedPartner = (partners || []).find((p: any) => p.id === deliveryPartnerId);
  const deliveryPartnerName = selectedPartner ? selectedPartner.name : "";

  const isDpLoading = loadingByDeliveryPartner && !!selectedPartner?.hasLoading;
  const isDpUnloading = unloadingByDeliveryPartner && !!selectedPartner?.hasUnloading;

  const loadingWorker = (workers || []).find((w: any) => w.id === loadingWorkerId);
  const loadingWorkerName = isDpLoading
    ? (deliveryPartnerName ? `${deliveryPartnerName} (Delivery Partner)` : "Delivery Partner")
    : (loadingWorker ? loadingWorker.name : "");
  const autoCalcLoadingCharge = isDpLoading
    ? (customPartnerLoadingRateType === "per brick"
        ? currentTotalQuantity * (parseFloat(customPartnerLoadingRate) || 0)
        : (parseFloat(customPartnerLoadingRate) || 0))
    : (loadingWorker ? currentTotalQuantity * Number(loadingWorker.loadingCost || 0) : 0);
  const loadingCharge = isLoadingCustomized
    ? (parseFloat(customLoadingChargeInput) || 0)
    : autoCalcLoadingCharge;

  const unloadingWorker = (workers || []).find((w: any) => w.id === unloadingWorkerId);
  const unloadingWorkerName = isDpUnloading
    ? (deliveryPartnerName ? `${deliveryPartnerName} (Delivery Partner)` : "Delivery Partner")
    : (unloadingWorker ? unloadingWorker.name : "");
  const autoCalcUnloadingCharge = isDpUnloading
    ? (customPartnerUnloadingRateType === "per brick"
        ? currentTotalQuantity * (parseFloat(customPartnerUnloadingRate) || 0)
        : (parseFloat(customPartnerUnloadingRate) || 0))
    : (unloadingWorker ? currentTotalQuantity * Number(unloadingWorker.unloadingCost || 0) : 0);
  const unloadingCharge = isUnloadingCustomized
    ? (parseFloat(customUnloadingChargeInput) || 0)
    : autoCalcUnloadingCharge;

  const shipmentCharge = Number(shipmentChargeInput) || 0;
  const extraAmountVal = Number(extraAmount) || 0;
  const subtotalBeforeDiscount = grossProductTotal + shipmentCharge + extraAmountVal + loadingCharge + unloadingCharge;
  const discountVal = parseFloat(discount) || 0;
  const calculatedDiscountAmount = discountType === "percent"
    ? (subtotalBeforeDiscount * discountVal) / 100
    : discountType === "per_brick"
    ? discountVal * currentTotalQuantity
    : discountVal;
  const calculatedTotal = Math.max(0, subtotalBeforeDiscount - calculatedDiscountAmount);
  const calculatedBalanceDue = Math.max(0, calculatedTotal - Number(paidAmount));

  const getMethodColor = (key: string) => {
    switch (key) {
      case "Cash":
        return colors.accent.success;
      case "UPI":
        return colors.accent.info;
      case "Bank Transfer":
        return colors.accent.primary;
      case "Cheque":
        return colors.accent.warning;
      default:
        return colors.text.muted;
    }
  };

  const syncSplitsToPaidAmount = (nextSplits: PaymentSplitRow[]) => {
    setPaymentSplits(nextSplits);
    const totalSplit = nextSplits.reduce((sum, row) => {
      const val = parseFloat(row.amount);
      return sum + (!isNaN(val) && val > 0 ? val : 0);
    }, 0);
    const rounded = Math.round(totalSplit * 100) / 100;
    setPaidAmount(String(rounded));
  };

  const handleEnableSplitPayment = () => {
    const firstMethod = paymentMethod || "Cash";
    const currentAmtNum = parseFloat(paidAmount);
    const firstAmount = !isNaN(currentAmtNum) && currentAmtNum > 0 ? String(currentAmtNum) : "";
    const secondMethod =
      PAYMENT_METHOD_OPTIONS.find((m) => m.key !== firstMethod)?.key || "UPI";
    const nextSplits: PaymentSplitRow[] = [
      { id: `split-1-${Date.now()}`, method: firstMethod, amount: firstAmount },
      { id: `split-2-${Date.now() + 1}`, method: secondMethod, amount: "" },
    ];
    setIsSplitPayment(true);
    syncSplitsToPaidAmount(nextSplits);
  };

  const handleDisableSplitPayment = () => {
    const firstWithAmt = paymentSplits.find((r) => (parseFloat(r.amount) || 0) > 0);
    if (firstWithAmt) {
      setPaymentMethod(firstWithAmt.method);
    } else if (paymentSplits[0]?.method) {
      setPaymentMethod(paymentSplits[0].method);
    }
    setIsSplitPayment(false);
    setPaymentSplits([]);
  };

  const handleAddSplitRow = () => {
    const used = new Set(paymentSplits.map((r) => r.method));
    const nextMethod =
      PAYMENT_METHOD_OPTIONS.find((m) => !used.has(m.key))?.key || "Cash";
    const nextSplits = [
      ...paymentSplits,
      { id: `split-${Date.now()}-${paymentSplits.length}`, method: nextMethod, amount: "" },
    ];
    syncSplitsToPaidAmount(nextSplits);
  };

  const handleUpdateSplitRow = (id: string, patch: Partial<PaymentSplitRow>) => {
    const nextSplits = paymentSplits.map((r) => (r.id === id ? { ...r, ...patch } : r));
    syncSplitsToPaidAmount(nextSplits);
  };

  const handleRemoveSplitRow = (id: string) => {
    const remaining = paymentSplits.filter((r) => r.id !== id);
    if (remaining.length <= 1) {
      if (remaining[0]) {
        setPaymentMethod(remaining[0].method);
        const val = parseFloat(remaining[0].amount);
        setPaidAmount(!isNaN(val) && val > 0 ? String(val) : "0");
      }
      setIsSplitPayment(false);
      setPaymentSplits([]);
      return;
    }
    syncSplitsToPaidAmount(remaining);
  };

  const applyQuickPaidAmount = (targetAmount: number) => {
    if (!isSplitPayment || paymentSplits.length === 0) {
      setPaidAmount(String(targetAmount));
      return;
    }
    const lastIdx = paymentSplits.length - 1;
    const otherSum = paymentSplits.slice(0, lastIdx).reduce((sum, r) => {
      const val = parseFloat(r.amount);
      return sum + (!isNaN(val) && val > 0 ? val : 0);
    }, 0);
    const remainder = Math.max(0, Math.round((targetAmount - otherSum) * 100) / 100);
    const nextSplits = paymentSplits.map((r, idx) =>
      idx === lastIdx ? { ...r, amount: remainder > 0 ? String(remainder) : "0" } : r
    );
    syncSplitsToPaidAmount(nextSplits);
  };

  const handleSaveInvoice = async (shouldShare = false) => {
    let finalItems = [...addedItems];

    // Auto-add the currently selected item if addedItems list is empty and user selected an item
    if (finalItems.length === 0 && selectedItemId) {
      const qtyNum = Number(quantity);
      const rateNum = Number(rate);
      const selectedItem = items.find((i: any) => i.id === selectedItemId);

      if (selectedItem && qtyNum > 0 && rateNum >= 0) {
        const availableStock = selectedItem.openingStock !== undefined ? selectedItem.openingStock : (selectedItem.stock || 0);
        if (isUnavailableToDeliver || qtyNum <= Number(availableStock)) {
          finalItems.push({
            itemId: selectedItemId,
            itemName: selectedItemName,
            quantity: qtyNum,
            rate: rateNum,
            rateType: selectedItem.rateType || "piece",
            grossTotal: qtyNum * rateNum,
          });
        } else {
          Alert.alert("Low Stock", `Only ${availableStock} units available in inventory for ${selectedItem.itemName}.`);
          return;
        }
      }
    }

    // 1. Validation
    if (isUnavailableToDeliver && !unavailableReason.trim()) {
      Alert.alert("Reason Required", "Please enter the reason why this order is unavailable to deliver.");
      handleOpenUnavailableModal();
      return;
    }

    if (!isUnavailableToDeliver && finalItems.length === 0) {
      Alert.alert("Error", "Please add at least one product to the bill.");
      return;
    }

    if (!selectedCustomerId && !isNewCustomer) {
      Alert.alert("Error", "Please select an existing customer or enter a new customer.");
      return;
    }

    // Validate split payments if enabled
    const mergedPaymentSplits: { method: string; amount: number }[] = [];
    if (isSplitPayment) {
      for (const row of paymentSplits) {
        const trimmed = row.amount.trim();
        if (trimmed === "") continue;
        const amt = Number(trimmed);
        if (isNaN(amt) || amt < 0) {
          Alert.alert("Invalid Payment", `Please enter a valid non-negative amount for ${row.method}.`);
          return;
        }
        if (amt > 0) {
          const roundedAmt = Math.round(amt * 100) / 100;
          const existing = mergedPaymentSplits.find((s) => s.method === row.method);
          if (existing) {
            existing.amount = Math.round((existing.amount + roundedAmt) * 100) / 100;
          } else {
            mergedPaymentSplits.push({ method: row.method, amount: roundedAmt });
          }
        }
      }
    }

    const resolvedPaymentMethod =
      mergedPaymentSplits.length > 0
        ? mergedPaymentSplits.map((s) => s.method).join(" + ")
        : paymentMethod || "Cash";

    const cleanedNewCustomerPhones = Array.from(
      new Set(newCustomerPhones.map((p) => p.trim()).filter(Boolean))
    );
    const primaryNewCustomerPhone = cleanedNewCustomerPhones[0] || "";

    if (isNewCustomer) {
      if (!newCustomerName.trim()) {
        Alert.alert("Error", "New customer name is required.");
        return;
      }
      for (const trimmedPhone of cleanedNewCustomerPhones) {
        const p1 = trimmedPhone.replace(/[^\d]/g, "");
        if (!p1) continue;
        const duplicate = customers.find((c: any) => {
          const existingPhones = [
            c.phone,
            ...(Array.isArray(c.phoneNumbers) ? c.phoneNumbers : []),
          ].filter(Boolean);
          return existingPhones.some((ep: string) => {
            const p2 = String(ep).replace(/[^\d]/g, "");
            if (!p2) return false;
            if (p1 === p2) return true;
            if (p1.length >= 10 && p2.length >= 10) {
              return p1.slice(-10) === p2.slice(-10);
            }
            return false;
          });
        });

        if (duplicate) {
          Alert.alert(
            "Customer Exists",
            `A customer with phone number "${trimmedPhone}" is already registered under the name "${duplicate.name}". Please select them from the search dropdown instead.`
          );
          return;
        }
      }
    }

    setSaving(true);
    try {
      let finalCustomerId = selectedCustomerId;
      let finalCustomerName = "";

      // Handle Unavailable to Deliver Order separately (no stock deduction, no ledger/balance impact)
      if (isUnavailableToDeliver) {
        if (isNewCustomer) {
          const customerPayload = {
            name: newCustomerName.trim(),
            phone: primaryNewCustomerPhone,
            phoneNumbers: cleanedNewCustomerPhones,
            address: newCustomerAddress.trim(),
            notes: newCustomerNotes.trim(),
            balance: 0,
            totalPending: 0,
            advanceAmount: 0,
            totalPaid: 0,
            createdAt: orderDate.toLocaleString(),
          };
          const customerDoc = await addDoc(collection(db, "customers"), customerPayload);
          finalCustomerId = customerDoc.id;
          finalCustomerName = customerPayload.name;
        } else {
          const targetEntity = allUnifiedCustomers.find((c: any) => c.id === selectedCustomerId);
          finalCustomerName = targetEntity ? (targetEntity.displayName || targetEntity.name || "") : "";
        }

        const targetEntity = allUnifiedCustomers.find((c: any) => c.id === finalCustomerId);
        const finalCustomerType = targetEntity ? targetEntity.customerType : "customer";
        const resolvedPhone = isNewCustomer
          ? primaryNewCustomerPhone
          : (targetEntity?.phone || targetEntity?.mobile || "");
        const resolvedPhoneNumbers = isNewCustomer
          ? cleanedNewCustomerPhones
          : (targetEntity?.phoneNumbers && targetEntity.phoneNumbers.length > 0
              ? targetEntity.phoneNumbers
              : (resolvedPhone ? [resolvedPhone] : []));
        const resolvedAddress = isNewCustomer ? newCustomerAddress.trim() : (targetEntity?.address || "");

        const unavailableId = await addUnavailableOrder({
          customerId: finalCustomerId,
          customerName: finalCustomerName,
          customerType: finalCustomerType,
          customerPhone: resolvedPhone,
          customerPhoneNumbers: resolvedPhoneNumbers,
          customerAddress: resolvedAddress,
          reason: unavailableReason.trim(),
          items: finalItems,
          total: finalItems.length > 0 ? calculatedTotal : 0,
          notes: billDescription.trim(),
          orderedDate: orderDate,
          createdAt: orderDate,
        });

        if (unavailableId) {
          Alert.alert(
            "Unavailable Order Saved",
            "Recorded only in the Customer Profile separate box and Sales Report Management."
          );
          setIsUnavailableToDeliver(false);
          setUnavailableReason("");
          setUnavailableReasonDraft("");
          router.push(`/customer-profile?id=${finalCustomerId}` as any);
          return;
        } else {
          throw new Error("Failed to save unavailable order.");
        }
      }

      // 2. Add customer to database if new
      let initExcessAdv = 0;
      const paidAmountNum = Number(paidAmount) || 0;
      if (paidAmountNum > calculatedTotal) {
        initExcessAdv = paidAmountNum - calculatedTotal;
      }

      if (isNewCustomer) {
        const customerPayload = {
          name: newCustomerName.trim(),
          phone: primaryNewCustomerPhone,
          phoneNumbers: cleanedNewCustomerPhones,
          address: newCustomerAddress.trim(),
          notes: newCustomerNotes.trim(),
          balance: -initExcessAdv,
          totalPending: -initExcessAdv,
          advanceAmount: initExcessAdv,
          totalPaid: paidAmountNum,
          createdAt: orderDate.toLocaleString(),
        };

        const customerDoc = await addDoc(collection(db, "customers"), customerPayload);
        finalCustomerId = customerDoc.id;
        finalCustomerName = customerPayload.name;
      } else {
        const targetEntity = allUnifiedCustomers.find((c: any) => c.id === selectedCustomerId);
        finalCustomerName = targetEntity ? targetEntity.displayName : "";
      }

      let previousBalanceVal = 0;
      if (!isNewCustomer) {
        const selectedEntity = allUnifiedCustomers.find((c: any) =>
          (selectedCustomerId && c.id === selectedCustomerId) ||
          (c.displayName && finalCustomerName && c.displayName.trim().toLowerCase() === finalCustomerName.trim().toLowerCase()) ||
          (c.name && finalCustomerName && c.name.trim().toLowerCase() === finalCustomerName.trim().toLowerCase()) ||
          (c.phone && customerSearch && c.phone.trim() === customerSearch.trim())
        );
        if (selectedEntity) {
          const rawBal = selectedEntity.totalPending !== undefined
            ? Number(selectedEntity.totalPending)
            : (selectedEntity.balance !== undefined ? Number(selectedEntity.balance) : Number(selectedEntity.pendingAmount || 0));
          const isNonCustomer = selectedEntity.customerType && selectedEntity.customerType !== "customer";
          previousBalanceVal = isNonCustomer ? -rawBal : rawBal;
        }
      }

      const targetEntity = allUnifiedCustomers.find((c: any) => c.id === finalCustomerId);
      const finalCustomerType = targetEntity ? targetEntity.customerType : "customer";

      const resolvedCustomerPhone = isNewCustomer
        ? primaryNewCustomerPhone
        : (targetEntity?.phone || targetEntity?.mobile || "");
      const resolvedCustomerPhoneNumbers = isNewCustomer
        ? cleanedNewCustomerPhones
        : (targetEntity?.phoneNumbers && targetEntity.phoneNumbers.length > 0
            ? targetEntity.phoneNumbers
            : (resolvedCustomerPhone ? [resolvedCustomerPhone] : []));
      const resolvedCustomerAddress = isNewCustomer
        ? newCustomerAddress.trim()
        : (targetEntity?.address || "");
      const resolvedCustomerGst = targetEntity?.gstNo || targetEntity?.gstin || "";

      const calcExcessAdv = Math.max(0, Number(paidAmount) - Math.max(0, calculatedTotal + previousBalanceVal));

      // 3. Create the order
      const orderPayload = {
        customerId: finalCustomerId,
        customerName: finalCustomerName,
        customerType: finalCustomerType,
        customerPhone: resolvedCustomerPhone,
        customerPhoneNumbers: resolvedCustomerPhoneNumbers,
        customerAddress: resolvedCustomerAddress,
        customerGst: resolvedCustomerGst,
        items: finalItems,
        grossTotal: grossProductTotal,
        shipmentCharge: shipmentCharge,
        extraAmount: extraAmountVal,
        extraAmountDescription: extraAmountDescription.trim(),
        description: billDescription.trim(),
        notes: billDescription.trim(),
        discount: discountVal,
        discountType: discountType,
        discountAmount: calculatedDiscountAmount,
        total: calculatedTotal,
        paidAmount: Number(paidAmount),
        advanceAmount: calcExcessAdv,
        excessAdvance: calcExcessAdv,
        paymentMethod: resolvedPaymentMethod,
        paymentMode: resolvedPaymentMethod,
        paymentType: resolvedPaymentMethod,
        ...(mergedPaymentSplits.length > 1 ? { paymentSplits: mergedPaymentSplits } : {}),
        balanceDue: calculatedBalanceDue,
        previousBalance: previousBalanceVal,
        deliveryPartnerId: deliveryPartnerId || null,
        collectorId: collectorId || null,
        collectorName: collectors.find((c: any) => c.id === collectorId)?.name || null,
        createdAt: orderDate,
        loadingByDeliveryPartner: !!(loadingByDeliveryPartner && selectedPartner?.hasLoading),
        deliveryPartnerLoadingRate: (loadingByDeliveryPartner && selectedPartner?.hasLoading) ? (parseFloat(customPartnerLoadingRate) || 0) : 0,
        deliveryPartnerLoadingRateType: (loadingByDeliveryPartner && selectedPartner?.hasLoading) ? customPartnerLoadingRateType : "per brick",
        loadingWorkerId: (loadingByDeliveryPartner && selectedPartner?.hasLoading) ? null : (loadingWorkerId || null),
        loadingWorkerName: loadingWorkerName || null,
        loadingCharge: loadingCharge,
        unloadingByDeliveryPartner: !!(unloadingByDeliveryPartner && selectedPartner?.hasUnloading),
        deliveryPartnerUnloadingRate: (unloadingByDeliveryPartner && selectedPartner?.hasUnloading) ? (parseFloat(customPartnerUnloadingRate) || 0) : 0,
        deliveryPartnerUnloadingRateType: (unloadingByDeliveryPartner && selectedPartner?.hasUnloading) ? customPartnerUnloadingRateType : "per brick",
        unloadingWorkerId: (unloadingByDeliveryPartner && selectedPartner?.hasUnloading) ? null : (unloadingWorkerId || null),
        unloadingWorkerName: unloadingWorkerName || null,
        unloadingCharge: unloadingCharge,
      };

      const orderId = await addOrder(orderPayload);
      if (orderId) {
        // Update existing customer balance & advance in Firestore if excess or payment was made
        const totalToSettle = Math.max(0, calculatedTotal + previousBalanceVal);
        const excessAdvanceVal = Math.max(0, paidAmountNum - totalToSettle);

        if (!isNewCustomer && finalCustomerId) {
          try {
            if (finalCustomerType === "customer") {
              const customerRef = doc(db, "customers", finalCustomerId);
              const customerSnap = await getDoc(customerRef);
              if (customerSnap.exists()) {
                const cData = customerSnap.data();
                const curBal = Number(cData.totalPending !== undefined ? cData.totalPending : (cData.balance || 0));
                const curPaid = Number(cData.totalPaid || 0);

                if (excessAdvanceVal > 0) {
                  const newBal = curBal < 0 ? curBal - excessAdvanceVal : -excessAdvanceVal;
                  const newAdvance = Math.abs(newBal);
                  await updateDoc(customerRef, {
                    balance: newBal,
                    totalPending: newBal,
                    advanceAmount: newAdvance,
                    totalPaid: curPaid + paidAmountNum,
                    lastTransactionDate: new Date(),
                  });
                } else if (paidAmountNum > 0) {
                  await updateDoc(customerRef, {
                    totalPaid: curPaid + paidAmountNum,
                    lastTransactionDate: new Date(),
                  });
                }
              }
            } else if (finalCustomerType === "worker") {
              const workerRef = doc(db, "workers", finalCustomerId);
              const workerSnap = await getDoc(workerRef);
              if (workerSnap.exists()) {
                const wData = workerSnap.data();
                const curPending = Number(wData.totalPending || 0);
                if (excessAdvanceVal > 0) {
                  await updateDoc(workerRef, {
                    totalPending: curPending - excessAdvanceVal,
                    updatedAt: new Date(),
                  });
                }
              }
            } else if (finalCustomerType === "supplier") {
              const supplierRef = doc(db, "raw_material_suppliers", finalCustomerId);
              const supplierSnap = await getDoc(supplierRef);
              if (supplierSnap.exists()) {
                const sData = supplierSnap.data();
                const curBal = Number(sData.balance || 0);
                if (excessAdvanceVal > 0) {
                  await updateDoc(supplierRef, {
                    balance: curBal - excessAdvanceVal,
                    updatedAt: new Date(),
                  });
                }
              }
            } else if (finalCustomerType === "delivery_partner") {
              const partnerRef = doc(db, "deliveryPartners", finalCustomerId);
              const partnerSnap = await getDoc(partnerRef);
              if (partnerSnap.exists()) {
                const pData = partnerSnap.data();
                const curPending = Number(pData.totalPending || 0);
                if (excessAdvanceVal > 0) {
                  await updateDoc(partnerRef, {
                    totalPending: curPending - excessAdvanceVal,
                    updatedAt: new Date(),
                  });
                }
              }
            }
          } catch (cErr) {
            console.error("Failed to update customer advance balance:", cErr);
          }
        }

        // Log transaction to payments collection for full accounting audit
        if (paidAmountNum > 0 && finalCustomerId) {
          try {
            if (mergedPaymentSplits.length > 1) {
              let remainingToSettle = totalToSettle;
              for (const split of mergedPaymentSplits) {
                const splitExcessAdv = Math.max(0, split.amount - remainingToSettle);
                remainingToSettle = Math.max(0, remainingToSettle - split.amount);
                await addDoc(collection(db, "payments"), {
                  customerId: finalCustomerId,
                  customerName: finalCustomerName,
                  amountReceived: split.amount,
                  discountAmount: 0,
                  advanceAmount: Math.round(splitExcessAdv * 100) / 100,
                  paymentMethod: split.method,
                  paymentMode: split.method,
                  paymentType: split.method,
                  isSplitPayment: true,
                  notes:
                    splitExcessAdv > 0
                      ? `Split payment (${split.method}) for Bill #${orderId.slice(-6).toUpperCase()} (incl. ₹${splitExcessAdv.toLocaleString("en-IN")} advance)`
                      : `Split payment (${split.method}) for Bill #${orderId.slice(-6).toUpperCase()}`,
                  orderId: orderId,
                  createdAt: orderDate,
                  date: orderDate,
                  paymentDate: orderDate,
                });
              }
            } else {
              await addDoc(collection(db, "payments"), {
                customerId: finalCustomerId,
                customerName: finalCustomerName,
                amountReceived: paidAmountNum,
                discountAmount: 0,
                advanceAmount: excessAdvanceVal,
                paymentMethod: resolvedPaymentMethod,
                paymentMode: resolvedPaymentMethod,
                paymentType: resolvedPaymentMethod,
                notes: excessAdvanceVal > 0
                  ? `Bill payment (incl. ₹${excessAdvanceVal.toLocaleString("en-IN")} advance credited to customer profile)`
                  : `Payment for Bill #${orderId.slice(-6).toUpperCase()}`,
                orderId: orderId,
                createdAt: orderDate,
                date: orderDate,
                paymentDate: orderDate,
              });
            }
          } catch (pErr) {
            console.error("Failed to log payment entry:", pErr);
          }
        }

        const createdInvoice = { id: orderId, ...orderPayload };
        if (shouldShare) {
          const transaction = adaptToTransactionData(createdInvoice, "invoice", userProfile);
          setSharingTransactionData(transaction);
          setShareBottomSheetVisible(true);
        } else {
          Alert.alert("Success", "Invoice recorded and stock updated.");
          router.push("/orders" as any);
        }
      } else {
        throw new Error("Failed to save order.");
      }
    } catch (err) {
      console.error(err);
      Alert.alert("Error", "Could not complete the invoice transaction.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <AnimatedPage>
      <ContactsModal
        visible={contactsVisible}
        onClose={() => setContactsVisible(false)}
        onSelectContact={handleImportContact}
      />
      <KeyboardAvoidingView
        behavior={kavBehavior}
        style={{ flex: 1 }}
      >
        <ScrollView
          contentContainerStyle={[styles.container, { paddingBottom: scrollBottomPadding }]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* Header */}
          <View style={styles.header}>
            <BackButton label="Dashboard" onPress={() => router.push("/")} style={{ marginBottom: 12 }} />
            <Text style={styles.title}>New Bill / Invoice</Text>
            <Text style={styles.subtitle}>Log customer purchase, issue billing, and deduct stock.</Text>
          </View>

          {/* Section 1: Customer Selection */}
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <MaterialIcons name="person" size={20} color={colors.accent.success} />
              <Text style={styles.sectionTitle}>1. Customer Details</Text>
            </View>

            {/* Customer Type Toggle */}
            <View style={styles.toggleRow}>
              <Pressable
                style={[styles.toggleBtn, !isNewCustomer && styles.toggleBtnActive]}
                onPress={() => setIsNewCustomer(false)}
              >
                <Text style={[styles.toggleBtnText, !isNewCustomer && styles.toggleBtnTextActive]}>
                  Search Registry
                </Text>
              </Pressable>
              <Pressable
                style={[styles.toggleBtn, isNewCustomer && styles.toggleBtnActive]}
                onPress={() => {
                  setIsNewCustomer(true);
                  setSelectedCustomerId("");
                  setCustomerSearch("");
                }}
              >
                <Text style={[styles.toggleBtnText, isNewCustomer && styles.toggleBtnTextActive]}>
                  Add New Client
                </Text>
              </Pressable>
            </View>

            {!isNewCustomer ? (
              <View style={{ zIndex: 10 }}>
                <Text style={styles.label}>Select Customer</Text>
                <View style={styles.dropdownInputRow}>
                  <TextInput
                    value={customerSearch}
                    onChangeText={(val) => {
                      setCustomerSearch(val);
                      setShowCustomerDropdown(true);
                    }}
                    onFocus={() => setShowCustomerDropdown(true)}
                    placeholder="Search by name or customer number..."
                    placeholderTextColor={colors.text.muted}
                    style={styles.input}
                  />
                  {customerSearch ? (
                    <Pressable
                      style={styles.clearBtn}
                      onPress={() => {
                        setCustomerSearch("");
                        setSelectedCustomerId("");
                        setCollectorId("");
                      }}
                    >
                      <MaterialIcons name="close" size={18} color={colors.text.muted} />
                    </Pressable>
                  ) : null}
                </View>

                {showCustomerDropdown && filteredCustomers.length > 0 && (
                  <View style={styles.dropdown}>
                    <ScrollView nestedScrollEnabled style={{ maxHeight: 150 }} keyboardShouldPersistTaps="handled">
                      {filteredCustomers.map((c: any) => (
                        <Pressable
                          key={c.id}
                          style={styles.dropdownItem}
                          onPress={() => handleSelectCustomer(c)}
                        >
                          <Text style={styles.dropdownItemText}>{c.displayName || c.name}</Text>
                          <Text style={styles.dropdownItemSub}>{c.subText || c.phone || "No phone"}</Text>
                        </Pressable>
                      ))}
                    </ScrollView>
                  </View>
                )}

                {/* Mark Profile Category Checkbox */}
                <Pressable
                  style={styles.markingCheckboxRow}
                  onPress={handleOpenMarkingModal}
                >
                  <MaterialIcons
                    name={selectedCustomerMarkings.length > 0 ? "check-box" : "check-box-outline-blank"}
                    size={22}
                    color={selectedCustomerMarkings.length > 0 ? colors.accent.primary : colors.text.muted}
                  />
                  <Text style={styles.markingCheckboxLabel}>Mark Profile Category</Text>
                </Pressable>

                {selectedCustomerMarkings.length > 0 && (
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
                    {selectedCustomerMarkings.map((tag: string) => {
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
                        </View>
                      );
                    })}
                  </View>
                )}
              </View>
            ) : (
              <View style={styles.formContainer}>
                <Pressable
                  style={styles.importContactsBtn}
                  onPress={() => setContactsVisible(true)}
                >
                  <MaterialIcons name="import-contacts" size={18} color={colors.bg.card} />
                  <Text style={styles.importContactsText}>Import From Contacts</Text>
                </Pressable>

                <Text style={styles.label}>Customer Name *</Text>
                <TextInput
                  value={newCustomerName}
                  onChangeText={setNewCustomerName}
                  placeholder="Enter client's full name"
                  placeholderTextColor={colors.text.muted}
                  style={styles.input}
                />

                <Text style={styles.label}>Mobile Number</Text>
                <View style={styles.phoneListContainer}>
                  {newCustomerPhones.map((phoneVal, idx) => (
                    <View key={idx} style={styles.phoneInputRow}>
                      <TextInput
                        value={phoneVal}
                        onChangeText={(val) => {
                          setNewCustomerPhones((prev) => {
                            const next = [...prev];
                            next[idx] = val;
                            return next;
                          });
                        }}
                        placeholder={idx === 0 ? "e.g. +91 9876543210" : `Mobile number ${idx + 1}`}
                        keyboardType="phone-pad"
                        placeholderTextColor={colors.text.muted}
                        style={[styles.input, { flex: 1, marginBottom: 0 }]}
                      />
                      {idx === 0 ? (
                        <Pressable
                          onPress={() => setNewCustomerPhones((prev) => [...prev, ""])}
                          style={styles.addPhoneBtn}
                          accessibilityLabel="Add another mobile number"
                          hitSlop={4}
                        >
                          <MaterialIcons name="add" size={20} color={colors.accent.primary} />
                        </Pressable>
                      ) : (
                        <Pressable
                          onPress={() =>
                            setNewCustomerPhones((prev) => prev.filter((_, i) => i !== idx))
                          }
                          style={styles.removePhoneBtn}
                          accessibilityLabel={`Remove mobile number ${idx + 1}`}
                          hitSlop={4}
                        >
                          <MaterialIcons name="close" size={18} color={colors.accent.danger} />
                        </Pressable>
                      )}
                    </View>
                  ))}
                </View>

                <Text style={styles.label}>Billing Address (Optional)</Text>
                <TextInput
                  value={newCustomerAddress}
                  onChangeText={setNewCustomerAddress}
                  placeholder="Enter delivery/billing address"
                  placeholderTextColor={colors.text.muted}
                  style={styles.input}
                />

                <Text style={styles.label}>Internal Notes (Optional)</Text>
                <TextInput
                  value={newCustomerNotes}
                  onChangeText={setNewCustomerNotes}
                  placeholder="Add special client terms or requests"
                  placeholderTextColor={colors.text.muted}
                  style={styles.input}
                />
              </View>
            )}

            {/* Unavailable to Deliver Checkbox */}
            <Pressable
              style={styles.markingCheckboxRow}
              onPress={handleOpenUnavailableModal}
            >
              <MaterialIcons
                name={isUnavailableToDeliver ? "check-box" : "check-box-outline-blank"}
                size={22}
                color={isUnavailableToDeliver ? "#D97706" : colors.text.muted}
              />
              <Text
                style={[
                  styles.markingCheckboxLabel,
                  isUnavailableToDeliver && { color: "#B45309", fontWeight: "700" },
                ]}
              >
                Unavailable to Deliver Order
              </Text>
            </Pressable>

            {isUnavailableToDeliver && unavailableReason.trim().length > 0 && (
              <View style={styles.unavailableReasonPreview}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                  <Text style={styles.unavailableReasonTag}>UNAVAILABLE REASON</Text>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                    <Pressable onPress={handleOpenUnavailableModal} hitSlop={8}>
                      <Text style={{ fontSize: 11.5, fontWeight: "700", color: colors.accent.primary }}>Edit</Text>
                    </Pressable>
                    <Pressable onPress={handleClearUnavailableReason} hitSlop={8}>
                      <MaterialIcons name="close" size={16} color={colors.accent.danger} />
                    </Pressable>
                  </View>
                </View>
                <Text style={styles.unavailableReasonText}>{unavailableReason}</Text>
              </View>
            )}

            <View style={styles.divider} />

            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
              <Text style={styles.label}>Bill Date *</Text>
              {isSameDay(orderDate, new Date()) && (
                <View style={{ backgroundColor: colors.accent.primary + "18", paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10 }}>
                  <Text style={{ fontSize: 11, fontWeight: "700", color: colors.accent.primary }}>Today</Text>
                </View>
              )}
            </View>

            {/* Quick Date Stepper & Picker Box */}
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 8 }}>
              <Pressable
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: colors.border.medium,
                  backgroundColor: colors.bg.primary,
                  alignItems: "center",
                  justifyContent: "center",
                }}
                onPress={() => {
                  const prev = new Date(orderDate);
                  prev.setDate(prev.getDate() - 1);
                  setOrderDate(prev);
                }}
              >
                <MaterialIcons name="chevron-left" size={24} color={colors.accent.primary} />
              </Pressable>

              <Pressable
                style={[styles.dateSelector, { flex: 1, marginBottom: 0 }]}
                onPress={() => setIsCalendarOpen(true)}
              >
                <MaterialIcons name="calendar-today" size={18} color={colors.accent.primary} style={{ marginRight: 8 }} />
                <Text style={styles.dateSelectorText}>
                  {orderDate.toLocaleDateString("en-IN", {
                    weekday: "short",
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
                </Text>
                <MaterialIcons name="edit" size={16} color={colors.text.muted} style={{ marginLeft: "auto" }} />
              </Pressable>

              <Pressable
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: colors.border.medium,
                  backgroundColor: colors.bg.primary,
                  alignItems: "center",
                  justifyContent: "center",
                }}
                onPress={() => {
                  const next = new Date(orderDate);
                  next.setDate(next.getDate() + 1);
                  setOrderDate(next);
                }}
              >
                <MaterialIcons name="chevron-right" size={24} color={colors.accent.primary} />
              </Pressable>
            </View>

            {/* Quick Date Pills */}
            <View style={{ flexDirection: "row", gap: 8, marginBottom: 14 }}>
              <Pressable
                style={({ pressed }) => [
                  {
                    flex: 1,
                    paddingVertical: 6,
                    paddingHorizontal: 8,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: isSameDay(orderDate, getYestDate()) ? colors.accent.primary : colors.border.medium,
                    backgroundColor: isSameDay(orderDate, getYestDate()) ? `${colors.accent.primary}18` : colors.bg.primary,
                    alignItems: "center",
                    justifyContent: "center",
                  },
                  pressed && { opacity: 0.8 },
                ]}
                onPress={() => setOrderDate(getYestDate())}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: isSameDay(orderDate, getYestDate()) ? "700" : "500",
                    color: isSameDay(orderDate, getYestDate()) ? colors.accent.primary : colors.text.secondary,
                  }}
                >
                  Yesterday
                </Text>
              </Pressable>

              <Pressable
                style={({ pressed }) => [
                  {
                    flex: 1,
                    paddingVertical: 6,
                    paddingHorizontal: 8,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: isSameDay(orderDate, new Date()) ? colors.accent.primary : colors.border.medium,
                    backgroundColor: isSameDay(orderDate, new Date()) ? `${colors.accent.primary}18` : colors.bg.primary,
                    alignItems: "center",
                    justifyContent: "center",
                  },
                  pressed && { opacity: 0.8 },
                ]}
                onPress={() => setOrderDate(new Date())}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: isSameDay(orderDate, new Date()) ? "700" : "500",
                    color: isSameDay(orderDate, new Date()) ? colors.accent.primary : colors.text.secondary,
                  }}
                >
                  Today
                </Text>
              </Pressable>

              <Pressable
                style={({ pressed }) => [
                  {
                    flex: 1,
                    paddingVertical: 6,
                    paddingHorizontal: 8,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: isSameDay(orderDate, getTomDate()) ? colors.accent.primary : colors.border.medium,
                    backgroundColor: isSameDay(orderDate, getTomDate()) ? `${colors.accent.primary}18` : colors.bg.primary,
                    alignItems: "center",
                    justifyContent: "center",
                  },
                  pressed && { opacity: 0.8 },
                ]}
                onPress={() => setOrderDate(getTomDate())}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: isSameDay(orderDate, getTomDate()) ? "700" : "500",
                    color: isSameDay(orderDate, getTomDate()) ? colors.accent.primary : colors.text.secondary,
                  }}
                >
                  Tomorrow
                </Text>
              </Pressable>
            </View>
          </View>

          {/* Section 2: Item Selection */}
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <MaterialIcons name="local-mall" size={20} color="#3B82F6" />
              <Text style={styles.sectionTitle}>2. Product details</Text>
            </View>

          <Text style={styles.label}>Select Product</Text>
          <View style={styles.pickerWrapper}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.itemsScroll}>
              <View style={styles.itemsRow}>
                {sortedItems.map((item: any) => {
                  const active = selectedItemId === item.id;
                  const stock = item.openingStock !== undefined ? item.openingStock : (item.stock || 0);

                  return (
                    <Pressable
                      key={item.id}
                      style={[
                        styles.itemCard,
                        active && styles.itemCardActive,
                      ]}
                      onPress={() => handleSelectItem(item.id)}
                    >
                      <Text style={[styles.itemCardName, active && styles.itemCardNameActive]}>
                        {item.itemName}
                      </Text>
                      {item.isWastage ? (
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginVertical: 2, backgroundColor: "#fffbeb", paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, alignSelf: "flex-start", borderWidth: 1, borderColor: "#fef3c7" }}>
                          <MaterialIcons name="recycling" size={11} color="#d97706" />
                          <Text style={{ fontSize: 9, fontWeight: "800", color: "#b45309", textTransform: "uppercase" }}>Wastage / Scrap</Text>
                        </View>
                      ) : item.status !== "Inactive" && item.itemType !== "raw_material" ? (
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginVertical: 2 }}>
                          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: "#10B981" }} />
                          <Text style={{ fontSize: 9, fontWeight: "700", color: "#10B981", textTransform: "uppercase" }}>Active</Text>
                        </View>
                      ) : null}
                      <Text style={styles.itemCardStock}>
                        Stock: <Text style={{ fontWeight: "800", color: colors.text.primary }}>{stock}</Text> units
                      </Text>
                      <Text style={styles.itemCardPrice}>₹{item.sellingRate || item.sellingPrice || 0}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </ScrollView>
          </View>

          <View style={styles.flexRow}>
            <View style={{ flex: 1, marginRight: 8 }}>
              <Text style={styles.label}>Quantity</Text>
              <TextInput
                value={quantity}
                onChangeText={setQuantity}
                keyboardType="numeric"
                placeholder="e.g. 1"
                placeholderTextColor={colors.text.muted}
                style={styles.input}
              />
            </View>
            <View style={{ flex: 1, marginLeft: 8 }}>
              <Text style={styles.label}>Selling Rate (₹)</Text>
              <TextInput
                value={rate}
                onChangeText={setRate}
                keyboardType="numeric"
                style={styles.input}
              />
              {customerPreviousProductRate !== null && (
                <Pressable
                  style={({ pressed }) => [
                    styles.prevRateBtn,
                    Number(rate) === customerPreviousProductRate.rate &&
                      rate.trim() !== "" &&
                      styles.prevRateBtnApplied,
                    pressed && { opacity: 0.8 },
                  ]}
                  onPress={() => setRate(String(customerPreviousProductRate.rate))}
                >
                  <MaterialIcons
                    name={
                      Number(rate) === customerPreviousProductRate.rate && rate.trim() !== ""
                        ? "check-circle"
                        : "history"
                    }
                    size={13}
                    color={
                      Number(rate) === customerPreviousProductRate.rate && rate.trim() !== ""
                        ? colors.accent.success
                        : colors.accent.primary
                    }
                  />
                  <Text
                    style={[
                      styles.prevRateBtnText,
                      Number(rate) === customerPreviousProductRate.rate &&
                        rate.trim() !== "" &&
                        styles.prevRateBtnTextApplied,
                    ]}
                    numberOfLines={1}
                  >
                    Prev Rate: ₹{customerPreviousProductRate.rate.toLocaleString("en-IN")}
                  </Text>
                </Pressable>
              )}
            </View>
          </View>

          {/* Add / Update Product to Bill Button */}
          <View style={{ flexDirection: "row", gap: 10, marginTop: 12 }}>
            <Pressable
              style={[styles.addButton, { flex: 1 }]}
              onPress={handleAddItem}
            >
              <MaterialIcons
                name={editingItemIndex !== null ? "check" : "add-shopping-cart"}
                size={18}
                color={colors.bg.card}
              />
              <Text style={styles.addButtonText}>
                {editingItemIndex !== null ? "Update Item in Bill" : "Add Product to Bill"}
              </Text>
            </Pressable>

            {editingItemIndex !== null && (
              <Pressable
                style={[
                  styles.addButton,
                  { backgroundColor: colors.bg.primary, borderWidth: 1, borderColor: colors.border.medium },
                ]}
                onPress={handleCancelEditItem}
              >
                <Text style={{ fontSize: 13, fontWeight: "600", color: colors.text.primary }}>
                  Cancel
                </Text>
              </Pressable>
            )}
          </View>

          {/* List of Added Items */}
          {addedItems.length > 0 && (
            <View style={styles.addedItemsContainer}>
              <Text style={styles.addedItemsTitle}>Added Items ({addedItems.length})</Text>
              {addedItems.map((item, idx) => {
                const isEditingThis = editingItemIndex === idx;

                return (
                  <View
                    key={idx}
                    style={[
                      styles.addedItemRow,
                      isEditingThis && styles.addedItemRowEditing,
                    ]}
                  >
                    <View style={styles.addedItemInfo}>
                      <Text style={styles.addedItemName}>{item.itemName}</Text>
                      <Text style={styles.addedItemSub}>
                        {item.quantity} {item.rateType || "piece"}(s) @ ₹{item.rate}
                      </Text>
                    </View>
                    <View style={styles.addedItemRight}>
                      <Text style={styles.addedItemTotal}>
                        ₹{(Number(item.grossTotal) || (Number(item.quantity) * Number(item.rate))).toLocaleString("en-IN")}
                      </Text>
                      <Pressable
                        style={styles.editItemBtn}
                        onPress={() => handleEditItemInForm(idx)}
                      >
                        <MaterialIcons
                          name="edit"
                          size={18}
                          color={isEditingThis ? colors.accent.primary : colors.text.muted}
                        />
                      </Pressable>
                      <Pressable
                        style={styles.removeItemBtn}
                        onPress={() => handleRemoveItem(idx)}
                      >
                        <MaterialIcons name="delete-outline" size={20} color={colors.accent.danger} />
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </View>

        {/* Section 3: Delivery Partner */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <MaterialIcons name="local-shipping" size={20} color={colors.accent.primary} />
            <Text style={styles.sectionTitle}>3. Shipments (Optional)</Text>
          </View>

          <Text style={styles.label}>Assign Delivery Partner</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.partnersScroll}>
            <View style={styles.partnersRow}>
              <Pressable
                style={[styles.partnerCard, !deliveryPartnerId && styles.partnerCardActive]}
                onPress={() => setDeliveryPartnerId("")}
              >
                <Text style={[styles.partnerName, !deliveryPartnerId && styles.partnerNameActive]}>
                  No Delivery (Self Pickup)
                </Text>
              </Pressable>

              {sortedDeliveryPartners.map((p: any) => {
                const active = deliveryPartnerId === p.id;
                return (
                  <Pressable
                    key={p.id}
                    style={[
                      styles.partnerCard,
                      active && styles.partnerCardActive,
                      p.isFavorite && !active && { backgroundColor: "#fef3c7", borderColor: "#fde047" },
                    ]}
                    onPress={() => setDeliveryPartnerId(p.id)}
                  >
                    <Text style={[styles.partnerName, active && styles.partnerNameActive, p.isFavorite && !active && { color: "#d97706" }]}>
                      {p.isFavorite ? "⭐ " : ""}{p.name} ({p.vehicleType || "Driver"})
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>

          {/* Selected partner details and distance input */}
          {(() => {
            const partner = partners.find((p: any) => p.id === deliveryPartnerId);
            if (!partner) return null;

            return (
              <View style={{ marginTop: 14 }}>
                <Text style={[styles.label, { color: colors.accent.primary, marginBottom: 8 }]}>
                  Delivery Rate Type
                </Text>
                <View style={styles.toggleRow}>
                  {[
                    { label: "Per KM", value: "kilometre" },
                    { label: "Per Brick", value: "per brick" },
                    { label: "Fixed Amount", value: "fixed amount" },
                  ].map((opt) => {
                    const active = customRateType === opt.value;
                    return (
                      <Pressable
                        key={opt.value}
                        style={[styles.toggleBtn, active && styles.toggleBtnActive]}
                        onPress={() => setCustomRateType(opt.value)}
                      >
                        <Text style={[styles.toggleBtnText, active && styles.toggleBtnTextActive]}>
                          {opt.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <View style={{ flexDirection: "row", gap: 12 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.label}>Rate (₹)</Text>
                    <TextInput
                      value={customRate}
                      onChangeText={setCustomRate}
                      keyboardType="numeric"
                      placeholder="e.g. 15"
                      placeholderTextColor={colors.text.muted}
                      style={styles.input}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.label}>Minimum Floor (₹)</Text>
                    <TextInput
                      value={customMinRate}
                      onChangeText={setCustomMinRate}
                      keyboardType="numeric"
                      placeholder="e.g. 500"
                      placeholderTextColor={colors.text.muted}
                      style={styles.input}
                    />
                  </View>
                </View>

                {customRateType === "kilometre" && (
                  <View>
                    <Text style={styles.label}>Delivery Distance (KM)</Text>
                    <TextInput
                      value={shipmentDistance}
                      onChangeText={setShipmentDistance}
                      keyboardType="numeric"
                      placeholder="e.g. 10"
                      placeholderTextColor={colors.text.muted}
                      style={styles.input}
                    />
                  </View>
                )}
              </View>
            );
          })()}
        </View>

        {/* Section 4: Shifting & Loading */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <MaterialIcons name="local-shipping" size={20} color={colors.accent.primary} />
            <Text style={styles.sectionTitle}>4. Shifting & Loading (Optional)</Text>
          </View>

          {/* Delivery Partner Loading Option */}
          {deliveryPartnerId && selectedPartner?.hasLoading ? (
            <View style={styles.dpOptionCard}>
              <Pressable
                style={[styles.dpToggleRow, loadingByDeliveryPartner && styles.dpToggleRowActive]}
                onPress={() => {
                  const nextVal = !loadingByDeliveryPartner;
                  setLoadingByDeliveryPartner(nextVal);
                  if (nextVal) {
                    setLoadingWorkerId("");
                    if (selectedPartner?.hasLoading) {
                      setCustomPartnerLoadingRate(String(selectedPartner.loadingRate || 0));
                      setCustomPartnerLoadingRateType(selectedPartner.loadingRateType || "per brick");
                    }
                  }
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
                  <MaterialIcons
                    name={loadingByDeliveryPartner ? "check-box" : "check-box-outline-blank"}
                    size={22}
                    color={loadingByDeliveryPartner ? colors.accent.primary : colors.text.muted}
                  />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.dpToggleTitle}>Delivery Partner Handles Loading</Text>
                    <Text style={styles.dpToggleSub}>
                      {selectedPartner?.name} {selectedPartner?.hasLoading ? `(Default: ₹${selectedPartner.loadingRate}/${selectedPartner.loadingRateType === "per brick" ? "brick" : "fixed"})` : "(Customizable rate)"}
                    </Text>
                  </View>
                </View>
                <View style={[styles.dpStatusBadge, loadingByDeliveryPartner && styles.dpStatusBadgeActive]}>
                  <Text style={[styles.dpStatusBadgeText, loadingByDeliveryPartner && styles.dpStatusBadgeTextActive]}>
                    {loadingByDeliveryPartner ? "Partner Selected" : "Use Worker"}
                  </Text>
                </View>
              </Pressable>

              {loadingByDeliveryPartner && (
                <View style={styles.dpRateAdjustRow}>
                  <View style={{ flexDirection: "row", gap: 8, marginBottom: 8 }}>
                    {["per brick", "fixed amount"].map((type) => {
                      const isSel = customPartnerLoadingRateType === type;
                      return (
                        <Pressable
                          key={type}
                          style={[styles.miniPill, isSel && styles.miniPillActive]}
                          onPress={() => setCustomPartnerLoadingRateType(type)}
                        >
                          <Text style={[styles.miniPillText, isSel && styles.miniPillTextActive]}>
                            {type === "per brick" ? "Per Brick" : "Fixed Amount"}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                    <Text style={styles.dpRateLabel}>
                      {customPartnerLoadingRateType === "per brick" ? "Rate (₹/brick):" : "Fixed Amount (₹):"}
                    </Text>
                    <TextInput
                      style={styles.dpRateInput}
                      value={customPartnerLoadingRate}
                      onChangeText={setCustomPartnerLoadingRate}
                      keyboardType="numeric"
                      placeholder="0.00"
                      placeholderTextColor={colors.text.muted}
                    />
                  </View>
                </View>
              )}
            </View>
          ) : null}

          {/* Loading Worker */}
          {!(loadingByDeliveryPartner && selectedPartner?.hasLoading) && (
            <>
              <Text style={styles.label}>Assign Loading Worker</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.partnersScroll}>
                <View style={styles.partnersRow}>
                  <Pressable
                    style={[styles.partnerCard, !loadingWorkerId && styles.partnerCardActive]}
                    onPress={() => setLoadingWorkerId("")}
                  >
                    <Text style={[styles.partnerName, !loadingWorkerId && styles.partnerNameActive]}>
                      No Loading Worker
                    </Text>
                  </Pressable>

                  {workers.filter((w: any) => w.status === "Active").map((w: any) => {
                    const active = loadingWorkerId === w.id;
                    return (
                      <Pressable
                        key={`load-${w.id}`}
                        style={[styles.partnerCard, active && styles.partnerCardActive]}
                        onPress={() => {
                          setLoadingWorkerId(w.id);
                          setLoadingByDeliveryPartner(false);
                        }}
                      >
                        <Text style={[styles.partnerName, active && styles.partnerNameActive]}>
                          {w.name} (₹{w.loadingCost || 0}/pc)
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </ScrollView>
            </>
          )}

          {/* Delivery Partner Unloading Option */}
          {deliveryPartnerId && selectedPartner?.hasUnloading ? (
            <View style={[styles.dpOptionCard, { marginTop: 14 }]}>
              <Pressable
                style={[styles.dpToggleRow, unloadingByDeliveryPartner && styles.dpToggleRowActive]}
                onPress={() => {
                  const nextVal = !unloadingByDeliveryPartner;
                  setUnloadingByDeliveryPartner(nextVal);
                  if (nextVal) {
                    setUnloadingWorkerId("");
                    if (selectedPartner?.hasUnloading) {
                      setCustomPartnerUnloadingRate(String(selectedPartner.unloadingRate || 0));
                      setCustomPartnerUnloadingRateType(selectedPartner.unloadingRateType || "per brick");
                    }
                  }
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
                  <MaterialIcons
                    name={unloadingByDeliveryPartner ? "check-box" : "check-box-outline-blank"}
                    size={22}
                    color={unloadingByDeliveryPartner ? colors.accent.primary : colors.text.muted}
                  />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.dpToggleTitle}>Delivery Partner Handles Unloading</Text>
                    <Text style={styles.dpToggleSub}>
                      {selectedPartner?.name} {selectedPartner?.hasUnloading ? `(Default: ₹${selectedPartner.unloadingRate}/${selectedPartner.unloadingRateType === "per brick" ? "brick" : "fixed"})` : "(Customizable rate)"}
                    </Text>
                  </View>
                </View>
                <View style={[styles.dpStatusBadge, unloadingByDeliveryPartner && styles.dpStatusBadgeActive]}>
                  <Text style={[styles.dpStatusBadgeText, unloadingByDeliveryPartner && styles.dpStatusBadgeTextActive]}>
                    {unloadingByDeliveryPartner ? "Partner Selected" : "Use Worker"}
                  </Text>
                </View>
              </Pressable>

              {unloadingByDeliveryPartner && (
                <View style={styles.dpRateAdjustRow}>
                  <View style={{ flexDirection: "row", gap: 8, marginBottom: 8 }}>
                    {["per brick", "fixed amount"].map((type) => {
                      const isSel = customPartnerUnloadingRateType === type;
                      return (
                        <Pressable
                          key={type}
                          style={[styles.miniPill, isSel && styles.miniPillActive]}
                          onPress={() => setCustomPartnerUnloadingRateType(type)}
                        >
                          <Text style={[styles.miniPillText, isSel && styles.miniPillTextActive]}>
                            {type === "per brick" ? "Per Brick" : "Fixed Amount"}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                    <Text style={styles.dpRateLabel}>
                      {customPartnerUnloadingRateType === "per brick" ? "Rate (₹/brick):" : "Fixed Amount (₹):"}
                    </Text>
                    <TextInput
                      style={styles.dpRateInput}
                      value={customPartnerUnloadingRate}
                      onChangeText={setCustomPartnerUnloadingRate}
                      keyboardType="numeric"
                      placeholder="0.00"
                      placeholderTextColor={colors.text.muted}
                    />
                  </View>
                </View>
              )}
            </View>
          ) : null}

          {/* Unloading Worker */}
          {!(unloadingByDeliveryPartner && selectedPartner?.hasUnloading) && (
            <>
              <Text style={[styles.label, { marginTop: (deliveryPartnerId && selectedPartner?.hasUnloading) ? 10 : 14 }]}>Assign Unloading Worker</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.partnersScroll}>
                <View style={styles.partnersRow}>
                  <Pressable
                    style={[styles.partnerCard, !unloadingWorkerId && styles.partnerCardActive]}
                    onPress={() => setUnloadingWorkerId("")}
                  >
                    <Text style={[styles.partnerName, !unloadingWorkerId && styles.partnerNameActive]}>
                      No Unloading Worker
                    </Text>
                  </Pressable>

                  {workers.filter((w: any) => w.status === "Active").map((w: any) => {
                    const active = unloadingWorkerId === w.id;
                    return (
                      <Pressable
                        key={`unload-${w.id}`}
                        style={[styles.partnerCard, active && styles.partnerCardActive]}
                        onPress={() => {
                          setUnloadingWorkerId(w.id);
                          setUnloadingByDeliveryPartner(false);
                        }}
                      >
                        <Text style={[styles.partnerName, active && styles.partnerNameActive]}>
                          {w.name} (₹{w.unloadingCost || 0}/pc)
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </ScrollView>
            </>
          )}
        </View>

        {/* Section 5: Balance Money Collector */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <MaterialIcons name="payments" size={20} color={colors.accent.primary} />
            <Text style={styles.sectionTitle}>5. Balance Money Collector (Optional)</Text>
          </View>

          <Text style={styles.label}>Assign Money Collector</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.partnersScroll}>
            <View style={styles.partnersRow}>
              <Pressable
                style={[styles.partnerCard, !collectorId && styles.collectorCardActive]}
                onPress={() => setCollectorId("")}
              >
                <Text style={[styles.partnerName, !collectorId && styles.collectorNameActive]}>
                  No Collector Assigned
                </Text>
              </Pressable>

              {collectors.map((c: any) => {
                const active = collectorId === c.id;
                return (
                  <Pressable
                    key={c.id}
                    style={[styles.partnerCard, active && styles.collectorCardActive]}
                    onPress={() => setCollectorId(c.id)}
                  >
                    <Text style={[styles.partnerName, active && styles.collectorNameActive]}>
                      {c.name} {c.area ? `(${c.area})` : ""}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>
        </View>

        {/* Section 6: Billing Calculations */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <MaterialIcons name="receipt" size={20} color={colors.accent.warning} />
            <Text style={styles.sectionTitle}>6. Billing & Payments</Text>
          </View>

          <View style={styles.calcRow}>
            <Text style={styles.calcLabel}>Gross Product Total:</Text>
            <Text style={styles.calcValue}>₹{grossProductTotal.toLocaleString("en-IN")}</Text>
          </View>

          {[
            {
              key: "loading",
              title: `Loading Charge${loadingWorkerName ? ` (${loadingWorkerName})` : isLoadingCustomized ? " (Manual)" : ""} (₹)`,
              isCustom: isLoadingCustomized,
              autoVal: autoCalcLoadingCharge,
              inputVal: customLoadingChargeInput,
              onReset: () => {
                setIsLoadingCustomized(false);
                setCustomLoadingChargeInput(String(autoCalcLoadingCharge));
              },
              onChange: (val: string) => {
                setIsLoadingCustomized(true);
                setCustomLoadingChargeInput(val);
              },
            },
            {
              key: "unloading",
              title: `Unloading Charge${unloadingWorkerName ? ` (${unloadingWorkerName})` : isUnloadingCustomized ? " (Manual)" : ""} (₹)`,
              isCustom: isUnloadingCustomized,
              autoVal: autoCalcUnloadingCharge,
              inputVal: customUnloadingChargeInput,
              onReset: () => {
                setIsUnloadingCustomized(false);
                setCustomUnloadingChargeInput(String(autoCalcUnloadingCharge));
              },
              onChange: (val: string) => {
                setIsUnloadingCustomized(true);
                setCustomUnloadingChargeInput(val);
              },
            },
          ].map((field, idx) => (
            <View key={field.key} style={idx === 0 ? { marginTop: 8 } : undefined}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <Text style={[styles.label, { flex: 1, marginRight: 8 }]}>{field.title}</Text>
                {field.isCustom && (
                  <Pressable
                    onPress={field.onReset}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 3,
                      marginBottom: 6,
                      paddingHorizontal: 8,
                      paddingVertical: 3,
                      backgroundColor: colors.accent.primary + "15",
                      borderRadius: 6,
                    }}
                  >
                    <MaterialIcons name="refresh" size={13} color={colors.accent.primary} />
                    <Text style={{ fontSize: 11, fontWeight: "700", color: colors.accent.primary }}>
                      Auto (₹{field.autoVal})
                    </Text>
                  </Pressable>
                )}
              </View>
              <TextInput
                value={field.isCustom ? field.inputVal : String(field.autoVal)}
                onChangeText={field.onChange}
                keyboardType="numeric"
                placeholder="0"
                placeholderTextColor={colors.text.muted}
                style={styles.input}
              />
            </View>
          ))}

          <Text style={styles.label}>Shipment Charge (₹)</Text>
          <TextInput
            value={shipmentChargeInput}
            onChangeText={setShipmentChargeInput}
            keyboardType="numeric"
            placeholder="0"
            placeholderTextColor={colors.text.muted}
            style={styles.input}
          />

          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={styles.label}>Extra Amount / Charge (₹)</Text>
            <Pressable
              style={{ flexDirection: "row", alignItems: "center", gap: 2, marginBottom: 6 }}
              onPress={() => setShowExtraDesc(!showExtraDesc)}
            >
              <MaterialIcons name={showExtraDesc ? "remove" : "add"} size={16} color={colors.accent.primary} />
              <Text style={{ fontSize: 11, fontWeight: "600", color: colors.accent.primary }}>Description</Text>
            </Pressable>
          </View>
          <TextInput
            value={extraAmount}
            onChangeText={setExtraAmount}
            keyboardType="numeric"
            placeholder="0"
            placeholderTextColor={colors.text.muted}
            style={styles.input}
          />

          {showExtraDesc && (
            <View>
              <Text style={styles.label}>Extra Charge Description</Text>
              <TextInput
                value={extraAmountDescription}
                onChangeText={setExtraAmountDescription}
                placeholder="e.g. Loading charge, packaging fee"
                placeholderTextColor={colors.text.muted}
                style={styles.input}
              />
            </View>
          )}

          {extraAmountVal > 0 && (
            <View style={styles.calcRow}>
              <Text style={styles.calcLabel}>Extra Amount:</Text>
              <Text style={styles.calcValue}>₹{extraAmountVal.toLocaleString("en-IN")}</Text>
            </View>
          )}

          {/* Discount Section */}
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 14 }}>
            <Text style={styles.label}>Discount (Optional)</Text>
            <View style={{ flexDirection: "row", borderRadius: 8, overflow: "hidden", borderWidth: 1, borderColor: colors.border.subtle, marginBottom: 6 }}>
              <Pressable
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  backgroundColor: discountType === "amount" ? colors.accent.primary : colors.bg.card,
                }}
                onPress={() => setDiscountType("amount")}
              >
                <Text style={{ fontSize: 11, fontWeight: "700", color: discountType === "amount" ? "#FFF" : colors.text.primary }}>
                  ₹ Flat
                </Text>
              </Pressable>
              <Pressable
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  backgroundColor: discountType === "percent" ? colors.accent.primary : colors.bg.card,
                }}
                onPress={() => setDiscountType("percent")}
              >
                <Text style={{ fontSize: 11, fontWeight: "700", color: discountType === "percent" ? "#FFF" : colors.text.primary }}>
                  % Percent
                </Text>
              </Pressable>
              <Pressable
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  backgroundColor: discountType === "per_brick" ? colors.accent.primary : colors.bg.card,
                }}
                onPress={() => setDiscountType("per_brick")}
              >
                <Text style={{ fontSize: 11, fontWeight: "700", color: discountType === "per_brick" ? "#FFF" : colors.text.primary }}>
                  ₹/Brick
                </Text>
              </Pressable>
            </View>
          </View>
          <TextInput
            value={discount}
            onChangeText={setDiscount}
            keyboardType="numeric"
            placeholder={
              discountType === "percent"
                ? "Discount % (e.g. 10)"
                : discountType === "per_brick"
                ? "Discount rate per brick (e.g. 0.50)"
                : "Discount Amount ₹ (e.g. 100)"
            }
            placeholderTextColor={colors.text.muted}
            style={styles.input}
          />

          {(() => {
            const selectedCustomerObj = !isNewCustomer
              ? allUnifiedCustomers.find((c: any) => c.id === selectedCustomerId)
              : null;
            let rawBal = 0;
            let isNonCustomer = false;

            if (selectedCustomerObj) {
              rawBal = selectedCustomerObj.totalPending !== undefined
                ? Number(selectedCustomerObj.totalPending)
                : Number(selectedCustomerObj.balance || 0);
              isNonCustomer = selectedCustomerObj.customerType && selectedCustomerObj.customerType !== "customer";
            }

            // Effective due owed BY client to business: positive = pending due, negative = advance credit
            const effectiveDueOwedByClient = isNonCustomer ? -rawBal : rawBal;
            const hasPendingDue = effectiveDueOwedByClient > 0;
            const hasAdvanceCredit = effectiveDueOwedByClient < 0;
            const pendingDueVal = Math.abs(effectiveDueOwedByClient);
            const advanceVal = Math.abs(effectiveDueOwedByClient);

            const totalWithOldDues = Math.max(0, calculatedTotal + effectiveDueOwedByClient);
            const paidAmountNum = Number(paidAmount) || 0;
            const excessAdvance = Math.max(0, paidAmountNum - totalWithOldDues);
            const totalNetUnpaid = Math.max(0, totalWithOldDues - paidAmountNum);

            return (
              <>
                <View style={styles.calcRow}>
                  <Text style={styles.calcLabel}>Subtotal (before Discount):</Text>
                  <Text style={styles.calcValue}>₹{subtotalBeforeDiscount.toLocaleString("en-IN")}</Text>
                </View>

                {calculatedDiscountAmount > 0 && (
                  <View style={styles.calcRow}>
                    <Text style={[styles.calcLabel, { color: colors.accent.success, fontWeight: "700" }]}>
                      Discount ({discountType === "percent" ? `${discount}%` : discountType === "per_brick" ? `₹${discount}/brick × ${currentTotalQuantity}` : "Flat"}):
                    </Text>
                    <Text style={[styles.calcValue, { color: colors.accent.success, fontWeight: "700" }]}>
                      -₹{calculatedDiscountAmount.toLocaleString("en-IN")}
                    </Text>
                  </View>
                )}

                <View style={styles.calcRow}>
                  <Text style={styles.calcLabel}>Current Order Total:</Text>
                  <Text style={styles.calcValue}>₹{calculatedTotal.toLocaleString("en-IN")}</Text>
                </View>

                {hasPendingDue && (
                  <View style={styles.calcRow}>
                    <Text style={[styles.calcLabel, { color: colors.accent.danger, fontWeight: "700" }]}>
                      Old Balance Due (Previous):
                    </Text>
                    <Text style={[styles.calcValue, { color: colors.accent.danger, fontWeight: "700" }]}>
                      +₹{pendingDueVal.toLocaleString("en-IN")}
                    </Text>
                  </View>
                )}

                {hasAdvanceCredit && (
                  <View style={styles.calcRow}>
                    <Text style={[styles.calcLabel, { color: colors.accent.success, fontWeight: "700" }]}>
                      Advance Balance (Plus Credit):
                    </Text>
                    <Text style={[styles.calcValue, { color: colors.accent.success, fontWeight: "700" }]}>
                      -₹{advanceVal.toLocaleString("en-IN")}
                    </Text>
                  </View>
                )}

                <View style={[styles.divider, { marginVertical: 6 }]} />

                <View style={styles.calcRow}>
                  <Text style={styles.calcLabelBold}>
                    {hasAdvanceCredit ? "Total Order Amount (after Advance):" : "Total Order Amount (incl. Old Dues):"}
                  </Text>
                  <Text style={[styles.calcValueBold, { color: colors.accent.primary }]}>
                    ₹{totalWithOldDues.toLocaleString("en-IN")}
                  </Text>
                </View>

                <View style={{ marginTop: 10, marginBottom: 6 }}>
                  <Text style={[styles.label, { marginBottom: 6 }]}>Amount Paid Today (₹)</Text>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                    <Pressable
                      style={({ pressed }) => [
                        {
                          flexDirection: "row",
                          alignItems: "center",
                          justifyContent: "center",
                          gap: 4,
                          backgroundColor: colors.accent.primary + "18",
                          borderColor: colors.accent.primary,
                          borderWidth: 1,
                          paddingHorizontal: 10,
                          paddingVertical: 6,
                          borderRadius: 6,
                          flexShrink: 1,
                        },
                        pressed && { opacity: 0.7 },
                      ]}
                      onPress={() => applyQuickPaidAmount(calculatedTotal)}
                    >
                      <MaterialIcons name="check-circle" size={14} color={colors.accent.primary} />
                      <Text style={{ fontSize: 11, fontWeight: "700", color: colors.accent.primary }} numberOfLines={1}>
                        Full Bill (₹{calculatedTotal.toLocaleString("en-IN")})
                      </Text>
                    </Pressable>

                    {hasPendingDue && (
                      <Pressable
                        style={({ pressed }) => [
                          {
                            flexDirection: "row",
                            alignItems: "center",
                            justifyContent: "center",
                            gap: 4,
                            backgroundColor: colors.accent.danger + "18",
                            borderColor: colors.accent.danger,
                            borderWidth: 1,
                            paddingHorizontal: 10,
                            paddingVertical: 6,
                            borderRadius: 6,
                            flexShrink: 1,
                          },
                          pressed && { opacity: 0.7 },
                        ]}
                        onPress={() => applyQuickPaidAmount(totalWithOldDues)}
                      >
                        <MaterialIcons name="account-balance-wallet" size={14} color={colors.accent.danger} />
                        <Text style={{ fontSize: 11, fontWeight: "700", color: colors.accent.danger }} numberOfLines={1}>
                          Incl. Old Dues (₹{totalWithOldDues.toLocaleString("en-IN")})
                        </Text>
                      </Pressable>
                    )}
                  </View>
                </View>

                {!isSplitPayment ? (
                  <>
                    <TextInput
                      value={paidAmount}
                      onChangeText={setPaidAmount}
                      keyboardType="numeric"
                      placeholder="0"
                      placeholderTextColor={colors.text.muted}
                      style={styles.input}
                    />

                    {/* Payment Method Selector */}
                    <View style={{ marginTop: 10, marginBottom: 8 }}>
                      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                        <Text style={[styles.label, { marginBottom: 0 }]}>Payment Method</Text>
                        <Pressable
                          style={({ pressed }) => [
                            styles.splitToggleBtn,
                            pressed && { opacity: 0.75 },
                          ]}
                          onPress={handleEnableSplitPayment}
                        >
                          <MaterialIcons name="call-split" size={14} color={colors.accent.primary} />
                          <Text style={styles.splitToggleBtnText}>+ Split / Multiple</Text>
                        </Pressable>
                      </View>
                      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                        {PAYMENT_METHOD_OPTIONS.map((method) => {
                          const methodColor = getMethodColor(method.key);
                          const isSelected = paymentMethod === method.key;
                          return (
                            <Pressable
                              key={method.key}
                              style={({ pressed }) => [
                                {
                                  flexDirection: "row",
                                  alignItems: "center",
                                  gap: 6,
                                  paddingVertical: 7,
                                  paddingHorizontal: 12,
                                  borderRadius: 8,
                                  borderWidth: 1.5,
                                  borderColor: isSelected ? methodColor : colors.border.subtle,
                                  backgroundColor: isSelected ? `${methodColor}15` : colors.bg.primary,
                                },
                                pressed && { opacity: 0.75 },
                              ]}
                              onPress={() => setPaymentMethod(method.key)}
                            >
                              <MaterialIcons
                                name={method.icon as any}
                                size={16}
                                color={isSelected ? methodColor : colors.text.muted}
                              />
                              <Text
                                style={{
                                  fontSize: 12,
                                  fontWeight: isSelected ? "700" : "600",
                                  color: isSelected ? methodColor : colors.text.secondary,
                                }}
                              >
                                {method.key}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>
                  </>
                ) : (
                  <View style={styles.splitPaymentBox}>
                    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <MaterialIcons name="call-split" size={16} color={colors.accent.primary} />
                        <Text style={[styles.label, { marginBottom: 0 }]}>
                          Split Payments ({paymentSplits.length})
                        </Text>
                      </View>
                      <Pressable
                        style={({ pressed }) => [
                          styles.splitToggleBtn,
                          { borderColor: colors.border.medium, backgroundColor: colors.bg.card },
                          pressed && { opacity: 0.75 },
                        ]}
                        onPress={handleDisableSplitPayment}
                      >
                        <Text style={[styles.splitToggleBtnText, { color: colors.text.secondary }]}>
                          Single Method
                        </Text>
                      </Pressable>
                    </View>

                    {paymentSplits.map((row, idx) => {
                      const activeColor = getMethodColor(row.method);
                      return (
                        <View key={row.id} style={styles.splitRowCard}>
                          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                            <Text style={{ fontSize: 11, fontWeight: "700", color: colors.text.muted }}>
                              Payment #{idx + 1}
                            </Text>
                            <Pressable
                              onPress={() => handleRemoveSplitRow(row.id)}
                              hitSlop={8}
                              style={{ padding: 2 }}
                            >
                              <MaterialIcons name="close" size={16} color={colors.accent.danger} />
                            </Pressable>
                          </View>

                          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
                            {PAYMENT_METHOD_OPTIONS.map((method) => {
                              const mColor = getMethodColor(method.key);
                              const isSelected = row.method === method.key;
                              return (
                                <Pressable
                                  key={method.key}
                                  style={({ pressed }) => [
                                    {
                                      flexDirection: "row",
                                      alignItems: "center",
                                      gap: 4,
                                      paddingVertical: 5,
                                      paddingHorizontal: 9,
                                      borderRadius: 7,
                                      borderWidth: 1.2,
                                      borderColor: isSelected ? mColor : colors.border.subtle,
                                      backgroundColor: isSelected ? `${mColor}15` : colors.bg.card,
                                    },
                                    pressed && { opacity: 0.75 },
                                  ]}
                                  onPress={() => handleUpdateSplitRow(row.id, { method: method.key })}
                                >
                                  <MaterialIcons
                                    name={method.icon as any}
                                    size={13}
                                    color={isSelected ? mColor : colors.text.muted}
                                  />
                                  <Text
                                    style={{
                                      fontSize: 11,
                                      fontWeight: isSelected ? "700" : "600",
                                      color: isSelected ? mColor : colors.text.secondary,
                                    }}
                                  >
                                    {method.key}
                                  </Text>
                                </Pressable>
                              );
                            })}
                          </View>

                          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                            <Text style={{ fontSize: 14, fontWeight: "700", color: activeColor }}>₹</Text>
                            <TextInput
                              value={row.amount}
                              onChangeText={(txt) => handleUpdateSplitRow(row.id, { amount: txt })}
                              keyboardType="numeric"
                              placeholder={`Amount via ${row.method}`}
                              placeholderTextColor={colors.text.muted}
                              style={[styles.input, { flex: 1, marginBottom: 0, paddingVertical: 8 }]}
                            />
                          </View>
                        </View>
                      );
                    })}

                    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 4 }}>
                      <Pressable
                        style={({ pressed }) => [
                          styles.addSplitRowBtn,
                          pressed && { opacity: 0.75 },
                        ]}
                        onPress={handleAddSplitRow}
                      >
                        <MaterialIcons name="add-circle-outline" size={15} color={colors.accent.primary} />
                        <Text style={{ fontSize: 12, fontWeight: "700", color: colors.accent.primary }}>
                          Add Another Method
                        </Text>
                      </Pressable>

                      <Text style={{ fontSize: 12.5, fontWeight: "800", color: colors.text.primary }}>
                        Total Paid: ₹{(Number(paidAmount) || 0).toLocaleString("en-IN")}
                      </Text>
                    </View>
                  </View>
                )}

                <View style={styles.divider} />

                <View style={styles.calcRow}>
                  <Text style={[styles.calcLabelBold, { flex: 1, flexShrink: 1 }]}>Total Balance Unpaid:</Text>
                  <Text
                    style={[
                      styles.calcValueBold,
                      { flexShrink: 0 },
                      totalNetUnpaid > 0 ? { color: colors.accent.danger } : { color: colors.accent.success },
                    ]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.75}
                  >
                    ₹{totalNetUnpaid.toLocaleString("en-IN")}
                  </Text>
                </View>

                {excessAdvance > 0 && (
                  <View
                    style={{
                      flexDirection: "column",
                      gap: 4,
                      backgroundColor: colors.accent.success + "15",
                      padding: 10,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: colors.accent.success + "40",
                      marginTop: 8,
                    }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <MaterialIcons name="arrow-circle-up" size={16} color={colors.accent.success} />
                        <Text style={{ fontSize: 12, fontWeight: "700", color: colors.accent.success }}>
                          Advance Credit Added:
                        </Text>
                      </View>
                      <Text style={{ fontSize: 14, fontWeight: "800", color: colors.accent.success }}>
                        +₹{excessAdvance.toLocaleString("en-IN")}
                      </Text>
                    </View>
                    <Text style={{ fontSize: 11, fontWeight: "600", color: colors.accent.success, opacity: 0.9 }}>
                      Remaining ₹{excessAdvance.toLocaleString("en-IN")} will go to advance in the customer profile.
                    </Text>
                  </View>
                )}
              </>
            );
          })()}
        </View>

        {/* Section 7: Description (Optional) */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <MaterialIcons name="description" size={20} color={colors.accent.primary} />
            <Text style={styles.sectionTitle}>7. Description (Optional)</Text>
          </View>

          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
            <Text style={styles.label}>Bill Notes / Description</Text>
            {billDescription.length > 0 && (
              <Pressable
                onPress={() => setBillDescription("")}
                hitSlop={8}
                style={{ flexDirection: "row", alignItems: "center", gap: 3, marginBottom: 6 }}
              >
                <MaterialIcons name="close" size={14} color={colors.text.muted} />
                <Text style={{ fontSize: 11, color: colors.text.muted, fontWeight: "600" }}>Clear</Text>
              </Pressable>
            )}
          </View>

          <TextInput
            value={billDescription}
            onChangeText={setBillDescription}
            placeholder="Add notes, site delivery instructions, purchase order ref, or terms..."
            placeholderTextColor={colors.text.muted}
            style={[styles.input, styles.textArea]}
            multiline
            numberOfLines={3}
            textAlignVertical="top"
          />

          {/* Quick Suggestion Chips */}
          <Text style={[styles.label, { fontSize: 11, marginTop: -4, marginBottom: 8 }]}>Quick Suggestions:</Text>
          <View style={styles.presetChipsRow}>
            {[
              "Site Delivery",
              "Balance on Unloading",
              "Urgent Delivery",
              "Cash on Delivery",
              "Self Pickup",
              "PO Confirmed",
            ].map((tag) => (
              <Pressable
                key={tag}
                style={({ pressed }) => [
                  styles.presetChip,
                  pressed && { opacity: 0.7 },
                ]}
                onPress={() => {
                  setBillDescription((prev) => {
                    const trimmed = prev.trim();
                    if (!trimmed) return tag;
                    if (trimmed.includes(tag)) return prev;
                    return `${trimmed}, ${tag}`;
                  });
                }}
              >
                <MaterialIcons name="add" size={12} color={colors.accent.primary} />
                <Text style={styles.presetChipText}>{tag}</Text>
              </Pressable>
            ))}
          </View>
        </View>

        {/* Save Actions */}
        {isUnavailableToDeliver ? (
          <View style={{ marginTop: 10, gap: 8 }}>
            <Text style={{ fontSize: 11.5, color: "#B45309", textAlign: "center", fontWeight: "600" }}>
              Marked Unavailable to Deliver: saved only in Customer Profile & Sales Report Management (no stock or balance change).
            </Text>
            <Pressable
              disabled={saving}
              style={[styles.saveBtn, { backgroundColor: "#D97706" }, saving && styles.saveBtnDisabled]}
              onPress={() => handleSaveInvoice(false)}
            >
              {saving ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <>
                  <MaterialIcons name="event-busy" size={20} color="#FFFFFF" />
                  <Text style={[styles.saveBtnText, { color: "#FFFFFF" }]}>Save Unavailable Order</Text>
                </>
              )}
            </Pressable>
          </View>
        ) : (
          <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
            <Pressable
              disabled={saving}
              style={[styles.saveBtn, { flex: 1 }, saving && styles.saveBtnDisabled]}
              onPress={() => handleSaveInvoice(false)}
            >
              {saving ? (
                <ActivityIndicator size="small" color={colors.bg.card} />
              ) : (
                <>
                  <MaterialIcons name="save" size={20} color={colors.bg.card} />
                  <Text style={styles.saveBtnText}>Save Bill</Text>
                </>
              )}
            </Pressable>

            <Pressable
              disabled={saving}
              style={[styles.saveBtn, { flex: 1.3, backgroundColor: "#2563EB" }, saving && styles.saveBtnDisabled]}
              onPress={() => handleSaveInvoice(true)}
            >
              {saving ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <>
                  <MaterialIcons name="share" size={20} color="#FFFFFF" />
                  <Text style={[styles.saveBtnText, { color: "#FFFFFF" }]}>Save & Share</Text>
                </>
              )}
            </Pressable>
          </View>
        )}
      </ScrollView>
      </KeyboardAvoidingView>

      <EasyCalendarModal
        visible={isCalendarOpen}
        date={orderDate}
        onSelectDate={setOrderDate}
        onClose={() => setIsCalendarOpen(false)}
        title="Select Bill Date"
      />
      <TransactionShareBottomSheet
        visible={shareBottomSheetVisible}
        transaction={sharingTransactionData}
        isDark={theme.isDark}
        onClose={() => setShareBottomSheetVisible(false)}
      />

      {/* Mark Profile Category Modal */}
      <Modal
        visible={isMarkingModalOpen}
        animationType="fade"
        transparent={true}
        onRequestClose={() => setIsMarkingModalOpen(false)}
      >
        <KeyboardAvoidingView
          behavior={kavBehavior}
          style={styles.modalBackdrop}
        >
          <Pressable style={styles.markingModalOverlay} onPress={() => setIsMarkingModalOpen(false)} />
          <View style={styles.markingModalContent}>
            <View style={styles.markingModalHeader}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
                <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: colors.accent.primary + "20", alignItems: "center", justifyContent: "center" }}>
                  <MaterialIcons name="label" size={20} color={colors.accent.primary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.markingModalTitle}>Mark Profile Category</Text>
                  <Text style={{ fontSize: 11, color: colors.text.muted }}>Tag client as Engineer, Ministry, Contractor, etc.</Text>
                </View>
              </View>
              <Pressable style={styles.markingModalCloseBtn} onPress={() => setIsMarkingModalOpen(false)}>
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
                                },
                              },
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
                                  },
                                },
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
              <View style={styles.markingActionsRow}>
                <Pressable
                  disabled={isSavingMarkings}
                  style={styles.markingCancelBtn}
                  onPress={() => setIsMarkingModalOpen(false)}
                >
                  <Text style={styles.markingCancelBtnText}>Cancel</Text>
                </Pressable>

                <Pressable
                  disabled={isSavingMarkings}
                  style={styles.markingSaveBtn}
                  onPress={handleSaveMarkings}
                >
                  {isSavingMarkings ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <MaterialIcons name="check-circle" size={18} color="#FFFFFF" style={{ marginRight: 6 }} />
                      <Text style={styles.markingSaveBtnText}>Save Markings</Text>
                    </>
                  )}
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Unavailable to Deliver Reason Modal */}
      <Modal
        visible={isUnavailableReasonModalOpen}
        animationType="fade"
        transparent={true}
        onRequestClose={() => setIsUnavailableReasonModalOpen(false)}
      >
        <KeyboardAvoidingView
          behavior={kavBehavior}
          style={styles.modalBackdrop}
        >
          <Pressable style={styles.markingModalOverlay} onPress={() => setIsUnavailableReasonModalOpen(false)} />
          <View style={styles.markingModalContent}>
            <View style={styles.markingModalHeader}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
                <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: "#FEF3C7", alignItems: "center", justifyContent: "center" }}>
                  <MaterialIcons name="event-busy" size={20} color="#D97706" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.markingModalTitle}>Unavailable to Deliver</Text>
                  <Text style={{ fontSize: 11, color: colors.text.muted }}>
                    Write the reason why this order cannot be delivered.
                  </Text>
                </View>
              </View>
              <Pressable style={styles.markingModalCloseBtn} onPress={() => setIsUnavailableReasonModalOpen(false)}>
                <MaterialIcons name="close" size={24} color={colors.text.muted} />
              </Pressable>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <Text style={[styles.label, { marginBottom: 6 }]}>Quick Reasons</Text>
              <View style={[styles.presetChipsRow, { marginBottom: 12 }]}>
                {[
                  "Vehicle Unavailable",
                  "Out of Stock",
                  "Customer Postponed",
                  "Site / Weather Issue",
                  "Driver Unavailable",
                ].map((preset) => (
                  <Pressable
                    key={preset}
                    style={styles.presetChip}
                    onPress={() => setUnavailableReasonDraft(preset)}
                  >
                    <MaterialIcons name="add" size={12} color={colors.accent.primary} />
                    <Text style={styles.presetChipText}>{preset}</Text>
                  </Pressable>
                ))}
              </View>

              <Text style={styles.label}>Reason *</Text>
              <TextInput
                value={unavailableReasonDraft}
                onChangeText={setUnavailableReasonDraft}
                placeholder="Write why this order is unavailable to deliver..."
                placeholderTextColor={colors.text.muted}
                multiline
                numberOfLines={3}
                textAlignVertical="top"
                style={[styles.input, styles.textArea, { minHeight: 88, marginBottom: 14 }]}
              />

              <View style={styles.markingActionsRow}>
                {isUnavailableToDeliver ? (
                  <Pressable
                    style={[styles.markingCancelBtn, { backgroundColor: colors.accent.danger }]}
                    onPress={handleClearUnavailableReason}
                  >
                    <Text style={styles.markingCancelBtnText}>Uncheck</Text>
                  </Pressable>
                ) : (
                  <Pressable
                    style={styles.markingCancelBtn}
                    onPress={() => setIsUnavailableReasonModalOpen(false)}
                  >
                    <Text style={styles.markingCancelBtnText}>Cancel</Text>
                  </Pressable>
                )}

                <Pressable
                  style={[styles.markingSaveBtn, { backgroundColor: "#D97706" }]}
                  onPress={handleConfirmUnavailableReason}
                >
                  <MaterialIcons name="check-circle" size={18} color="#FFFFFF" style={{ marginRight: 6 }} />
                  <Text style={styles.markingSaveBtnText}>Confirm Reason</Text>
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </AnimatedPage>
  );
}

const getStyles = (theme: any) => {
  const { colors } = theme;
  return StyleSheet.create({
  container: {
    padding: 16,
    backgroundColor: colors.bg.primary,
    flexGrow: 1,
    paddingBottom: 40,
  },
  header: {
    marginBottom: 20,
  },
  backBtn: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 8,
    alignSelf: "flex-start",
  },
  backText: {
    fontSize: 15,
    fontWeight: "600",
    color: colors.text.secondary,
    marginLeft: 6,
  },
  title: {
    fontSize: 24,
    fontWeight: "700",
    color: colors.text.primary,
  },
  subtitle: {
    fontSize: 13,
    color: colors.text.muted,
    marginTop: 2,
  },
  section: {
    backgroundColor: colors.bg.card,
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 14,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: colors.text.primary,
  },
  toggleRow: {
    flexDirection: "row",
    backgroundColor: colors.border.subtle,
    borderRadius: 10,
    padding: 3,
    marginBottom: 14,
  },
  toggleBtn: {
    flex: 1,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
  },
  toggleBtnActive: {
    backgroundColor: colors.bg.card,
    shadowColor: "#000",
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  toggleBtnText: {
    fontSize: 13,
    fontWeight: "600",
    color: colors.text.muted,
  },
  toggleBtnTextActive: {
    color: colors.text.primary,
    fontWeight: "700",
  },
  label: {
    fontSize: 12,
    fontWeight: "600",
    color: colors.text.muted,
    marginBottom: 6,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.border.medium,
    borderRadius: 10,
    height: 42,
    paddingHorizontal: 12,
    color: colors.text.primary,
    fontSize: 14,
    backgroundColor: colors.bg.primary,
    marginBottom: 14,
  },
  dropdownInputRow: {
    position: "relative",
    justifyContent: "center",
  },
  clearBtn: {
    position: "absolute",
    right: 12,
    top: 12,
  },
  dropdown: {
    borderWidth: 1,
    borderColor: colors.border.medium,
    borderRadius: 10,
    backgroundColor: colors.bg.card,
    marginTop: -8,
    marginBottom: 14,
    shadowColor: "#000",
    shadowOpacity: 0.05,
    shadowRadius: 5,
    elevation: 3,
    maxHeight: 150,
    overflow: "hidden",
  },
  dropdownItem: {
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  dropdownItemText: {
    fontSize: 14,
    fontWeight: "700",
    color: colors.text.primary,
  },
  dropdownItemSub: {
    fontSize: 11,
    color: colors.text.muted,
    marginTop: 2,
  },
  formContainer: {
    gap: 2,
  },
  phoneListContainer: {
    gap: 8,
    marginBottom: 14,
  },
  phoneInputRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  addPhoneBtn: {
    width: 42,
    height: 42,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.accent.primary + "40",
    backgroundColor: colors.accent.primary + "15",
    alignItems: "center",
    justifyContent: "center",
  },
  removePhoneBtn: {
    width: 42,
    height: 42,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.accent.danger + "40",
    backgroundColor: colors.accent.danger + "12",
    alignItems: "center",
    justifyContent: "center",
  },
  importContactsBtn: {
    flexDirection: "row",
    backgroundColor: "#10B981",
    height: 38,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginBottom: 14,
  },
  importContactsText: {
    color: colors.bg.card,
    fontWeight: "700",
    fontSize: 13,
  },
  pickerWrapper: {
    marginBottom: 14,
  },
  itemsScroll: {
    flexDirection: "row",
  },
  itemsRow: {
    flexDirection: "row",
    gap: 10,
  },
  itemCard: {
    backgroundColor: colors.bg.card,
    borderWidth: 1.5,
    borderColor: colors.border.subtle,
    borderRadius: 12,
    padding: 12,
    width: 120,
  },
  itemCardActive: {
    borderColor: "#3B82F6",
    backgroundColor: "#6C5CE720",
  },
  itemCardName: {
    fontSize: 13,
    fontWeight: "700",
    color: colors.text.primary,
    marginBottom: 4,
  },
  itemCardNameActive: {
    color: "#1e40af",
  },
  itemCardStock: {
    fontSize: 10,
    color: colors.text.muted,
  },
  itemCardPrice: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.text.primary,
    marginTop: 6,
  },
  flexRow: {
    flexDirection: "row",
  },
  prevRateBtn: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 5,
    marginTop: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: `${colors.accent.primary}14`,
    borderWidth: 1,
    borderColor: `${colors.accent.primary}40`,
  },
  prevRateBtnApplied: {
    backgroundColor: `${colors.accent.success}14`,
    borderColor: `${colors.accent.success}50`,
  },
  prevRateBtnText: {
    fontSize: 11.5,
    fontWeight: "700",
    color: colors.accent.primary,
  },
  prevRateBtnTextApplied: {
    color: colors.accent.success,
  },
  splitToggleBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: `${colors.accent.primary}45`,
    backgroundColor: `${colors.accent.primary}12`,
  },
  splitToggleBtnText: {
    fontSize: 11.5,
    fontWeight: "700",
    color: colors.accent.primary,
  },
  splitPaymentBox: {
    marginTop: 4,
    marginBottom: 8,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    backgroundColor: colors.bg.primary,
    gap: 8,
  },
  splitRowCard: {
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    backgroundColor: colors.bg.card,
  },
  addSplitRowBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: `${colors.accent.primary}12`,
    borderWidth: 1,
    borderColor: `${colors.accent.primary}35`,
  },
  calcRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginVertical: 4,
  },
  calcLabel: {
    fontSize: 14,
    color: colors.text.muted,
  },
  calcValue: {
    fontSize: 14,
    fontWeight: "700",
    color: colors.text.primary,
  },
  calcLabelBold: {
    fontSize: 15,
    fontWeight: "800",
    color: colors.text.primary,
  },
  calcValueBold: {
    fontSize: 16,
    fontWeight: "800",
    color: colors.text.primary,
  },
  divider: {
    height: 1,
    backgroundColor: colors.border.subtle,
    marginVertical: 12,
  },
  partnersScroll: {
    flexDirection: "row",
  },
  partnersRow: {
    flexDirection: "row",
    gap: 8,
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
    backgroundColor: "#f5f3ff",
    borderColor: colors.accent.primary,
  },
  collectorCardActive: {
    backgroundColor: "#6C5CE720",
    borderColor: colors.accent.primary,
  },
  partnerName: {
    fontSize: 12,
    fontWeight: "600",
    color: colors.text.secondary,
  },
  partnerNameActive: {
    color: "#6d28d9",
    fontWeight: "700",
  },
  collectorNameActive: {
    color: colors.accent.primary,
    fontWeight: "700",
  },
  dpOptionCard: {
    backgroundColor: colors.bg.primary,
    borderWidth: 1,
    borderColor: colors.border.medium,
    borderRadius: 12,
    padding: 10,
    marginBottom: 8,
  },
  dpToggleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  dpToggleRowActive: {},
  dpToggleTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: colors.text.primary,
  },
  dpToggleSub: {
    fontSize: 11,
    color: colors.text.muted,
    marginTop: 1,
  },
  dpStatusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: colors.bg.card,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  dpStatusBadgeActive: {
    backgroundColor: `${colors.accent.primary}18`,
    borderColor: colors.accent.primary,
  },
  dpStatusBadgeText: {
    fontSize: 10.5,
    fontWeight: "600",
    color: colors.text.muted,
  },
  dpStatusBadgeTextActive: {
    color: colors.accent.primary,
    fontWeight: "800",
  },
  dpRateAdjustRow: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border.subtle,
  },
  miniPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: colors.bg.card,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  miniPillActive: {
    backgroundColor: `${colors.accent.primary}18`,
    borderColor: colors.accent.primary,
  },
  miniPillText: {
    fontSize: 11,
    fontWeight: "600",
    color: colors.text.muted,
  },
  miniPillTextActive: {
    color: colors.accent.primary,
    fontWeight: "700",
  },
  dpRateLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: colors.text.secondary,
  },
  dpRateInput: {
    borderWidth: 1,
    borderColor: colors.border.medium,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    fontSize: 13,
    color: colors.text.primary,
    backgroundColor: colors.bg.card,
    width: 90,
  },
  saveBtn: {
    backgroundColor: colors.accent.success,
    height: 48,
    borderRadius: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginTop: 10,
    shadowColor: colors.accent.success,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 4,
  },
  saveBtnDisabled: {
    backgroundColor: "#86efac",
    elevation: 0,
  },
  saveBtnText: {
    color: colors.bg.card,
    fontSize: 15,
    fontWeight: "700",
  },
  addButton: {
    backgroundColor: "#3B82F6",
    height: 40,
    borderRadius: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginTop: 10,
    marginBottom: 14,
  },
  addButtonText: {
    color: colors.bg.card,
    fontSize: 13,
    fontWeight: "700",
  },
  addedItemsContainer: {
    marginTop: 14,
    borderTopWidth: 1,
    borderTopColor: colors.border.subtle,
    paddingTop: 14,
  },
  addedItemsTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: colors.text.primary,
    marginBottom: 10,
  },
  addedItemRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: colors.bg.primary,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 8,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  addedItemRowEditing: {
    borderColor: colors.accent.primary,
    backgroundColor: colors.bg.card,
  },
  addedItemInfo: {
    flex: 1,
  },
  addedItemName: {
    fontSize: 13,
    fontWeight: "700",
    color: colors.text.primary,
  },
  addedItemSub: {
    fontSize: 11,
    color: colors.text.muted,
    marginTop: 2,
  },
  addedItemRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  addedItemTotal: {
    fontSize: 13,
    fontWeight: "700",
    color: colors.text.primary,
  },
  editItemBtn: {
    padding: 4,
  },
  removeItemBtn: {
    padding: 4,
  },
  dateSelector: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: colors.border.medium,
    borderRadius: 10,
    height: 42,
    paddingHorizontal: 12,
    backgroundColor: colors.bg.primary,
    marginBottom: 14,
  },
  dateSelectorText: {
    fontSize: 14,
    color: colors.text.primary,
    fontWeight: "500",
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    alignItems: "center",
    justifyContent: "center",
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
  textArea: {
    height: 76,
    paddingTop: 10,
    paddingBottom: 10,
    textAlignVertical: "top",
  },
  presetChipsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  presetChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 6,
    backgroundColor: colors.accent.primary + "12",
    borderWidth: 1,
    borderColor: colors.accent.primary + "30",
  },
  presetChipText: {
    fontSize: 11,
    fontWeight: "600",
    color: colors.accent.primary,
  },
  markingCheckboxRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 10,
    paddingVertical: 4,
  },
  markingCheckboxLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: colors.text.primary,
  },
  markingModalOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  markingModalContent: {
    backgroundColor: colors.bg.card,
    borderRadius: 20,
    padding: 18,
    width: "92%",
    maxWidth: 440,
    maxHeight: "85%",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
    elevation: 10,
  },
  markingModalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 14,
  },
  markingModalTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: colors.text.primary,
  },
  markingModalCloseBtn: {
    padding: 4,
  },
  markingActionsRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 10,
  },
  markingCancelBtn: {
    flex: 1,
    backgroundColor: colors.text.muted,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  markingCancelBtnText: {
    color: "#FFFFFF",
    fontWeight: "700",
    fontSize: 14,
  },
  markingSaveBtn: {
    flex: 1.5,
    backgroundColor: colors.accent.primary,
    paddingVertical: 12,
    borderRadius: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  markingSaveBtnText: {
    color: "#FFFFFF",
    fontWeight: "700",
    fontSize: 14,
  },
  unavailableReasonPreview: {
    marginTop: 6,
    backgroundColor: theme.isDark ? "#78350F25" : "#FFFBEB",
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: "#F59E0B45",
    borderLeftWidth: 3,
    borderLeftColor: "#D97706",
  },
  unavailableReasonTag: {
    fontSize: 10,
    fontWeight: "800",
    color: "#B45309",
    letterSpacing: 0.4,
  },
  unavailableReasonText: {
    fontSize: 13,
    fontWeight: "600",
    color: colors.text.primary,
  },
})
};

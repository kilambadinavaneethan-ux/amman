import React from "react";
import { View, Text, StyleSheet } from "react-native";
import { MaterialIcons } from "@expo/vector-icons";

interface LowStockConsumptionWarningProps {
  currentStock: number;
  reorderThreshold: number;
  qtyInput: string;
  unit?: string;
}

/**
 * Non-blocking amber alert displayed in Log Stock Out modals when
 * current or projected remaining stock is at or below the reorder threshold.
 */
export default function LowStockConsumptionWarning({
  currentStock,
  reorderThreshold,
  qtyInput,
  unit = "unit",
}: LowStockConsumptionWarningProps) {
  const parsedQty = parseFloat(qtyInput);
  const hasValidQty = !isNaN(parsedQty) && parsedQty > 0 && parsedQty <= currentStock;
  const projectedStock = hasValidQty ? currentStock - parsedQty : currentStock;

  let message = "";
  if (hasValidQty && projectedStock <= reorderThreshold) {
    message = `Low Stock Alert: Stock will drop to ${projectedStock} ${unit} (reorder threshold: ${reorderThreshold}). You can still log this stock out.`;
  } else if (currentStock <= reorderThreshold) {
    message = `Low Stock Alert: Current stock (${currentStock} ${unit}) is at or below reorder threshold (${reorderThreshold}). You can still log this stock out.`;
  }

  if (!message) return null;

  return (
    <View style={styles.warningBox}>
      <MaterialIcons name="warning-amber" size={16} color="#d97706" />
      <Text style={styles.warningText}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  warningBox: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#fffbeb",
    borderWidth: 1,
    borderColor: "#fde68a",
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    gap: 8,
    marginBottom: 14,
  },
  warningText: {
    color: "#92400e",
    fontSize: 12,
    fontWeight: "600",
    flex: 1,
    lineHeight: 16,
  },
});

import React, { useMemo, useState } from "react";
import { View, Text, StyleSheet, Pressable, TextInput } from "react-native";
import { MaterialIcons } from "@expo/vector-icons";
import { useTheme } from "../../app/context/ThemeContext";

export const RAW_MATERIAL_UNITS = [
  { label: "Bag", value: "bag" },
  { label: "Ton", value: "ton" },
  { label: "CFT", value: "cft" },
  { label: "Kg", value: "kg" },
  { label: "Liter", value: "liter" },
  { label: "Piece", value: "piece" },
  { label: "Unit", value: "unit" },
];

interface RawMaterialUnitSelectorProps {
  selectedUnit: string;
  onSelectUnit: (unit: string) => void;
  disabled?: boolean;
}

export default function RawMaterialUnitSelector({
  selectedUnit,
  onSelectUnit,
  disabled = false,
}: RawMaterialUnitSelectorProps) {
  const { theme } = useTheme();
  const { colors } = theme;
  const styles = useMemo(() => getStyles(theme), [theme]);

  const [showCustomInput, setShowCustomInput] = useState(false);
  const [customUnitText, setCustomUnitText] = useState("");
  const [customError, setCustomError] = useState("");

  const isPresetUnit = useMemo(
    () =>
      RAW_MATERIAL_UNITS.some(
        (u) => u.value.toLowerCase() === (selectedUnit || "").trim().toLowerCase()
      ),
    [selectedUnit]
  );

  const handleApplyCustomUnit = () => {
    const trimmed = customUnitText.trim();
    if (!trimmed) {
      setCustomError("Please enter a unit name.");
      return;
    }

    const matchedPreset = RAW_MATERIAL_UNITS.find(
      (u) =>
        u.value.toLowerCase() === trimmed.toLowerCase() ||
        u.label.toLowerCase() === trimmed.toLowerCase()
    );

    onSelectUnit(matchedPreset ? matchedPreset.value : trimmed);
    setCustomUnitText("");
    setCustomError("");
    setShowCustomInput(false);
  };

  return (
    <View>
      <View style={styles.unitsGrid}>
        {RAW_MATERIAL_UNITS.map((u) => {
          const isSelected =
            (selectedUnit || "").trim().toLowerCase() === u.value.toLowerCase();
          return (
            <Pressable
              key={u.value}
              style={[styles.unitPill, isSelected && styles.unitPillActive]}
              onPress={() => {
                onSelectUnit(u.value);
                setShowCustomInput(false);
                setCustomError("");
              }}
              disabled={disabled}
            >
              <Text style={[styles.unitPillText, isSelected && styles.unitPillTextActive]}>
                {u.label}
              </Text>
            </Pressable>
          );
        })}

        {selectedUnit && !isPresetUnit ? (
          <Pressable
            style={[styles.unitPill, styles.unitPillActive]}
            onPress={() => {
              setCustomUnitText(selectedUnit);
              setShowCustomInput(true);
              setCustomError("");
            }}
            disabled={disabled}
          >
            <Text style={[styles.unitPillText, styles.unitPillTextActive]}>
              {selectedUnit}
            </Text>
          </Pressable>
        ) : null}

        <Pressable
          style={[styles.unitPill, styles.addUnitPill, showCustomInput && styles.unitPillActive]}
          onPress={() => {
            setShowCustomInput((prev) => !prev);
            setCustomError("");
          }}
          disabled={disabled}
        >
          <MaterialIcons
            name={showCustomInput ? "close" : "add"}
            size={15}
            color={showCustomInput ? colors.accent.primary : colors.text.muted}
          />
          <Text style={[styles.unitPillText, showCustomInput && styles.unitPillTextActive]}>
            {showCustomInput ? "Cancel" : "Add Unit"}
          </Text>
        </Pressable>
      </View>

      {showCustomInput ? (
        <View style={styles.customInputContainer}>
          <View style={styles.customInputRow}>
            <TextInput
              style={styles.customInput}
              value={customUnitText}
              onChangeText={(text) => {
                setCustomUnitText(text);
                if (customError) setCustomError("");
              }}
              placeholder="e.g. Box, Roll, Meter, Drum"
              placeholderTextColor={colors.text.muted}
              editable={!disabled}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={handleApplyCustomUnit}
            />
            <Pressable
              style={[styles.addBtn, disabled && styles.addBtnDisabled]}
              onPress={handleApplyCustomUnit}
              disabled={disabled}
            >
              <Text style={styles.addBtnText}>Add</Text>
            </Pressable>
          </View>
          {customError ? <Text style={styles.errorText}>{customError}</Text> : null}
        </View>
      ) : null}
    </View>
  );
}

const getStyles = (theme: any) => {
  const { colors, radius } = theme;
  return StyleSheet.create({
    unitsGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    unitPill: {
      borderWidth: 1.5,
      borderColor: colors.border.subtle,
      borderRadius: 20,
      paddingVertical: 8,
      paddingHorizontal: 16,
      backgroundColor: colors.bg.primary,
    },
    addUnitPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      borderStyle: "dashed",
    },
    unitPillActive: {
      borderColor: colors.accent.primary,
      backgroundColor: "#6C5CE720",
    },
    unitPillText: {
      fontSize: 13,
      fontWeight: "600",
      color: colors.text.muted,
    },
    unitPillTextActive: {
      color: colors.accent.primary,
      fontWeight: "700",
    },
    customInputContainer: {
      marginTop: 10,
    },
    customInputRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    customInput: {
      flex: 1,
      backgroundColor: colors.bg.primary,
      borderWidth: 1.5,
      borderColor: colors.border.subtle,
      borderRadius: radius.md,
      height: 42,
      paddingHorizontal: 12,
      fontSize: 14,
      color: colors.text.primary,
    },
    addBtn: {
      backgroundColor: colors.accent.primary,
      height: 42,
      paddingHorizontal: 16,
      borderRadius: radius.md,
      justifyContent: "center",
      alignItems: "center",
    },
    addBtnDisabled: {
      opacity: 0.6,
    },
    addBtnText: {
      color: "#fff",
      fontSize: 13,
      fontWeight: "700",
    },
    errorText: {
      marginTop: 6,
      fontSize: 12,
      color: colors.accent.danger,
      fontWeight: "500",
    },
  });
};

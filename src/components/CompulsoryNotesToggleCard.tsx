import React, { useMemo } from "react";
import { View, Text, StyleSheet, Switch } from "react-native";
import { MaterialIcons } from "@expo/vector-icons";
import { useTheme } from "../../app/context/ThemeContext";

interface CompulsoryNotesToggleCardProps {
  value: boolean;
  onValueChange: (enabled: boolean) => void;
  disabled?: boolean;
}

/**
 * Toggle card for configuring whether Notes / Reference are required
 * when logging stock in (+ Log Stock In) for a raw material.
 */
export default function CompulsoryNotesToggleCard({
  value,
  onValueChange,
  disabled = false,
}: CompulsoryNotesToggleCardProps) {
  const { theme } = useTheme();
  const { colors } = theme;
  const styles = useMemo(() => getStyles(theme), [theme]);

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={[styles.iconWrap, value && styles.iconWrapActive]}>
          <MaterialIcons
            name="speaker-notes"
            size={22}
            color={value ? colors.accent.primary : colors.text.muted}
          />
        </View>
        <View style={{ flex: 1 }}>
          <View style={styles.titleRow}>
            <Text style={styles.title}>Notes Compulsory (+ Log Stock In)</Text>
            <View style={[styles.statusBadge, value && styles.statusBadgeActive]}>
              <Text style={[styles.statusBadgeText, value && styles.statusBadgeTextActive]}>
                {value ? "Important" : "Not Important"}
              </Text>
            </View>
          </View>
          <Text style={styles.desc}>
            {value
              ? "ON: Important — Notes / Reference is required in Raw Material Stock → + Log Stock In."
              : "OFF: Not Important — Notes / Reference is optional when logging stock in."}
          </Text>
        </View>
        <Switch
          value={value}
          onValueChange={onValueChange}
          disabled={disabled}
          trackColor={{ false: colors.border.medium, true: colors.accent.primary }}
          thumbColor="#FFFFFF"
        />
      </View>
    </View>
  );
}

const getStyles = (theme: any) => {
  const { colors } = theme;
  return StyleSheet.create({
    card: {
      backgroundColor: colors.bg.primary,
      borderWidth: 1.5,
      borderColor: colors.border.subtle,
      borderRadius: 14,
      padding: 14,
      gap: 12,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    iconWrap: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: colors.bg.card,
      justifyContent: "center",
      alignItems: "center",
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    iconWrapActive: {
      backgroundColor: `${colors.accent.primary}15`,
      borderColor: `${colors.accent.primary}40`,
    },
    titleRow: {
      flexDirection: "row",
      alignItems: "center",
      flexWrap: "wrap",
      gap: 6,
    },
    title: {
      fontSize: 14,
      fontWeight: "700",
      color: colors.text.primary,
    },
    desc: {
      fontSize: 11.5,
      color: colors.text.muted,
      marginTop: 2,
      lineHeight: 16,
    },
    statusBadge: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
      backgroundColor: colors.bg.card,
      borderWidth: 1,
      borderColor: colors.border.medium,
    },
    statusBadgeActive: {
      backgroundColor: `${colors.accent.primary}18`,
      borderColor: colors.accent.primary,
    },
    statusBadgeText: {
      fontSize: 10.5,
      fontWeight: "700",
      color: colors.text.muted,
    },
    statusBadgeTextActive: {
      color: colors.accent.primary,
    },
  });
};

import React from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { MaterialIcons } from "@expo/vector-icons";
import { useTheme } from "../context/ThemeContext";
import { useZoom } from "../context/ZoomContext";

function ZoomToggleButton() {
  const { theme } = useTheme();
  const { isZoomMode, zoomPercent, toggleZoomMode } = useZoom();

  return (
    <Pressable
      onPress={toggleZoomMode}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={
        isZoomMode
          ? `Disable Zoom Mode, currently at ${zoomPercent} percent`
          : `Enable Zoom Mode, currently at 100 percent`
      }
      accessibilityState={{ selected: isZoomMode }}
      style={({ pressed }) => [
        styles.button,
        isZoomMode
          ? styles.buttonOn
          : [
              styles.buttonOff,
              {
                backgroundColor: theme.colors.bg.primary,
                borderColor: theme.colors.border.medium,
              },
            ],
        pressed && styles.pressed,
      ]}
    >
      <MaterialIcons
        name="zoom-in"
        size={14}
        color={isZoomMode ? "#FFFFFF" : theme.colors.text.muted}
      />
      <Text
        style={[
          styles.label,
          isZoomMode
            ? styles.labelOn
            : { color: theme.colors.text.muted },
        ]}
        numberOfLines={1}
        maxFontSizeMultiplier={1.15}
      >
        {isZoomMode ? `${zoomPercent}%` : "100%"}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
    flexShrink: 0,
  },
  buttonOff: {
    backgroundColor: "#F1F5F9",
    borderColor: "#CBD5E1",
  },
  buttonOn: {
    backgroundColor: "#2563EB",
    borderColor: "#1D4ED8",
    shadowColor: "#2563EB",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 3,
  },
  label: {
    fontSize: 11,
    fontWeight: "700",
  },
  labelOn: {
    color: "#FFFFFF",
    fontWeight: "800",
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.96 }],
  },
});

export default React.memo(ZoomToggleButton);

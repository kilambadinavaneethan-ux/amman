import React, { useEffect, useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { MaterialIcons } from "@expo/vector-icons";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useTheme } from "../context/ThemeContext";
import { useZoom } from "../context/ZoomContext";

const PANEL_HEIGHT = 48;

function ZoomControlPanel() {
  const { theme } = useTheme();
  const {
    isZoomMode,
    zoomPercent,
    minZoom,
    maxZoom,
    zoomIn,
    zoomOut,
    resetZoom,
    disableZoomMode,
  } = useZoom();

  const progress = useSharedValue(isZoomMode ? 1 : 0);

  useEffect(() => {
    progress.value = withTiming(isZoomMode ? 1 : 0, {
      duration: 220,
      easing: Easing.out(Easing.cubic),
    });
  }, [isZoomMode, progress]);

  const animatedContainerStyle = useAnimatedStyle(() => ({
    height: progress.value * PANEL_HEIGHT,
    opacity: progress.value,
    transform: [{ translateY: (progress.value - 1) * 10 }],
  }));

  const styles = useMemo(() => getStyles(theme), [theme]);
  const canZoomOut = zoomPercent > Math.round(minZoom * 100);
  const canZoomIn = zoomPercent < Math.round(maxZoom * 100);
  const isDefault = zoomPercent === 100;

  return (
    <Animated.View
      pointerEvents={isZoomMode ? "auto" : "none"}
      style={[styles.wrapper, animatedContainerStyle]}
      accessibilityElementsHidden={!isZoomMode}
      importantForAccessibility={isZoomMode ? "auto" : "no-hide-descendants"}
    >
      <View style={styles.panel}>
        {/* Minus button */}
        <Pressable
          onPress={zoomOut}
          disabled={!canZoomOut}
          accessibilityRole="button"
          accessibilityLabel="Zoom out by 10 percent"
          style={({ pressed }) => [
            styles.stepBtn,
            !canZoomOut && styles.disabledBtn,
            pressed && canZoomOut && styles.pressed,
          ]}
        >
          <MaterialIcons
            name="remove"
            size={18}
            color={canZoomOut ? "#1E293B" : "#94A3B8"}
          />
        </Pressable>

        {/* Live Zoom Percentage */}
        <View style={styles.percentPill}>
          <Text style={styles.percentText} numberOfLines={1} maxFontSizeMultiplier={1.1}>
            Zoom {zoomPercent}%
          </Text>
        </View>

        {/* Plus button */}
        <Pressable
          onPress={zoomIn}
          disabled={!canZoomIn}
          accessibilityRole="button"
          accessibilityLabel="Zoom in by 10 percent"
          style={({ pressed }) => [
            styles.stepBtn,
            !canZoomIn && styles.disabledBtn,
            pressed && canZoomIn && styles.pressed,
          ]}
        >
          <MaterialIcons
            name="add"
            size={18}
            color={canZoomIn ? "#1E293B" : "#94A3B8"}
          />
        </Pressable>

        {/* Reset button */}
        <Pressable
          onPress={resetZoom}
          accessibilityRole="button"
          accessibilityLabel="Reset zoom to 100 percent"
          style={({ pressed }) => [
            styles.resetBtn,
            isDefault && styles.resetBtnMuted,
            pressed && styles.pressed,
          ]}
        >
          <Text style={[styles.resetText, isDefault && styles.resetTextMuted]} maxFontSizeMultiplier={1.1}>
            Reset
          </Text>
        </Pressable>

        {/* Close button */}
        <Pressable
          onPress={disableZoomMode}
          accessibilityRole="button"
          accessibilityLabel="Close Zoom Mode"
          style={({ pressed }) => [
            styles.closeBtn,
            pressed && styles.pressed,
          ]}
        >
          <MaterialIcons name="close" size={16} color="#FFFFFF" />
        </Pressable>
      </View>
    </Animated.View>
  );
}

const getStyles = (theme: any) =>
  StyleSheet.create({
    wrapper: {
      overflow: "hidden",
      backgroundColor: theme.colors.bg.card,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.border.subtle,
      zIndex: 20,
    },
    panel: {
      height: PANEL_HEIGHT,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingHorizontal: 12,
      backgroundColor: "#EFF6FF",
    },
    stepBtn: {
      width: 34,
      height: 32,
      borderRadius: 10,
      backgroundColor: "#FFFFFF",
      borderWidth: 1,
      borderColor: "#BFDBFE",
      alignItems: "center",
      justifyContent: "center",
    },
    disabledBtn: {
      backgroundColor: "#F1F5F9",
      borderColor: "#E2E8F0",
    },
    percentPill: {
      minWidth: 88,
      height: 32,
      paddingHorizontal: 10,
      borderRadius: 10,
      backgroundColor: "#2563EB",
      alignItems: "center",
      justifyContent: "center",
    },
    percentText: {
      color: "#FFFFFF",
      fontSize: 12,
      fontWeight: "800",
      letterSpacing: 0.2,
    },
    resetBtn: {
      height: 32,
      paddingHorizontal: 12,
      borderRadius: 10,
      backgroundColor: "#FFFFFF",
      borderWidth: 1,
      borderColor: "#93C5FD",
      alignItems: "center",
      justifyContent: "center",
    },
    resetBtnMuted: {
      borderColor: "#CBD5E1",
      backgroundColor: "#F8FAFC",
    },
    resetText: {
      fontSize: 12,
      fontWeight: "700",
      color: "#2563EB",
    },
    resetTextMuted: {
      color: "#64748B",
    },
    closeBtn: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: "#EF4444",
      alignItems: "center",
      justifyContent: "center",
    },
    pressed: {
      opacity: 0.78,
      transform: [{ scale: 0.95 }],
    },
  });

export default React.memo(ZoomControlPanel);

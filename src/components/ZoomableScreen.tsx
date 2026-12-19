import React, { useMemo, type ReactNode } from "react";
import { LayoutChangeEvent, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";
import { useZoom } from "../context/ZoomContext";

function clampWorklet(val: number, min: number, max: number): number {
  "worklet";
  return Math.min(Math.max(val, min), max);
}

function ZoomableScreen({ children }: { children: ReactNode }) {
  const {
    isZoomMode,
    isZoomModeSV,
    scale,
    savedScale,
    translateX,
    translateY,
    savedTranslateX,
    savedTranslateY,
    viewportWidth,
    viewportHeight,
    minZoom,
    maxZoom,
    zoomPercent,
    syncZoomPercentFromGesture,
    updateViewportSize,
  } = useZoom();

  const startFocalX = useSharedValue(0);
  const startFocalY = useSharedValue(0);
  const lastReportedPercent = useSharedValue(100);

  const handleLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    updateViewportSize(width, height);
  };

  const isScaledUp = isZoomMode && zoomPercent > 100;

  const pinchGesture = useMemo(
    () =>
      Gesture.Pinch()
        .enabled(isZoomMode)
        .onStart((e) => {
          if (!isZoomModeSV.value) return;
          savedScale.value = scale.value;
          savedTranslateX.value = translateX.value;
          savedTranslateY.value = translateY.value;
          startFocalX.value = e.focalX;
          startFocalY.value = e.focalY;
          lastReportedPercent.value = Math.round(scale.value * 100);
        })
        .onUpdate((e) => {
          if (!isZoomModeSV.value) return;
          const baseScale = savedScale.value;
          const nextScale = clampWorklet(baseScale * e.scale, minZoom, maxZoom);
          const w = viewportWidth.value;
          const h = viewportHeight.value;

          if (nextScale <= minZoom + 0.001) {
            scale.value = minZoom;
            translateX.value = 0;
            translateY.value = 0;
          } else {
            const ratio = nextScale / baseScale;
            const focalOffsetX = startFocalX.value - w / 2;
            const focalOffsetY = startFocalY.value - h / 2;
            const dragDeltaX = e.focalX - startFocalX.value;
            const dragDeltaY = e.focalY - startFocalY.value;

            const rawTx =
              focalOffsetX - (focalOffsetX - savedTranslateX.value) * ratio + dragDeltaX;
            const rawTy =
              focalOffsetY - (focalOffsetY - savedTranslateY.value) * ratio + dragDeltaY;

            const maxTx = Math.max(0, (w * (nextScale - 1)) / 2);
            const maxTy = Math.max(0, (h * (nextScale - 1)) / 2);

            scale.value = nextScale;
            translateX.value = clampWorklet(rawTx, -maxTx, maxTx);
            translateY.value = clampWorklet(rawTy, -maxTy, maxTy);
          }

          const pct = Math.round(scale.value * 100);
          if (pct !== lastReportedPercent.value) {
            lastReportedPercent.value = pct;
            runOnJS(syncZoomPercentFromGesture)(scale.value);
          }
        })
        .onEnd(() => {
          if (!isZoomModeSV.value) return;
          savedScale.value = scale.value;
          savedTranslateX.value = translateX.value;
          savedTranslateY.value = translateY.value;
          runOnJS(syncZoomPercentFromGesture)(scale.value);
        }),
    [
      isZoomMode,
      isZoomModeSV,
      scale,
      savedScale,
      translateX,
      translateY,
      savedTranslateX,
      savedTranslateY,
      startFocalX,
      startFocalY,
      viewportWidth,
      viewportHeight,
      minZoom,
      maxZoom,
      lastReportedPercent,
      syncZoomPercentFromGesture,
    ],
  );

  // Single-finger pan is enabled ONLY when Zoom Mode is ON and zoom > 100%
  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(isScaledUp)
        .minPointers(1)
        .maxPointers(1)
        .averageTouches(true)
        .onStart(() => {
          savedTranslateX.value = translateX.value;
          savedTranslateY.value = translateY.value;
        })
        .onUpdate((e) => {
          if (!isZoomModeSV.value || scale.value <= minZoom + 0.001) return;
          const w = viewportWidth.value;
          const h = viewportHeight.value;
          const maxTx = Math.max(0, (w * (scale.value - 1)) / 2);
          const maxTy = Math.max(0, (h * (scale.value - 1)) / 2);

          translateX.value = clampWorklet(
            savedTranslateX.value + e.translationX,
            -maxTx,
            maxTx,
          );
          translateY.value = clampWorklet(
            savedTranslateY.value + e.translationY,
            -maxTy,
            maxTy,
          );
        })
        .onEnd(() => {
          savedTranslateX.value = translateX.value;
          savedTranslateY.value = translateY.value;
        }),
    [
      isScaledUp,
      isZoomModeSV,
      scale,
      translateX,
      translateY,
      savedTranslateX,
      savedTranslateY,
      viewportWidth,
      viewportHeight,
      minZoom,
    ],
  );

  const composedGesture = useMemo(
    () => Gesture.Simultaneous(pinchGesture, panGesture),
    [pinchGesture, panGesture],
  );

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value },
    ],
  }));

  return (
    <View style={styles.clipContainer} onLayout={handleLayout}>
      <GestureDetector gesture={composedGesture}>
        <Animated.View style={[styles.content, animatedStyle]}>
          {children}
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  clipContainer: {
    flex: 1,
    overflow: "hidden",
  },
  content: {
    flex: 1,
  },
});

export default React.memo(ZoomableScreen);

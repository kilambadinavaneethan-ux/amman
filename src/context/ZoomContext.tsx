import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname } from "expo-router";
import {
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

export const MIN_ZOOM = 1.0;
export const DEFAULT_ZOOM = 1.0;
export const MAX_ZOOM = 3.0;
export const ZOOM_STEP = 0.1;

function clampScale(val: number): number {
  "worklet";
  return Math.min(Math.max(val, MIN_ZOOM), MAX_ZOOM);
}

function clampTranslationValue(
  val: number,
  dimension: number,
  scaleVal: number,
): number {
  "worklet";
  if (dimension <= 0 || scaleVal <= 1) return 0;
  const maxOffset = (dimension * (scaleVal - 1)) / 2;
  return Math.min(Math.max(val, -maxOffset), maxOffset);
}

export interface ZoomContextType {
  isZoomMode: boolean;
  isZoomModeSV: SharedValue<boolean>;
  scale: SharedValue<number>;
  savedScale: SharedValue<number>;
  translateX: SharedValue<number>;
  translateY: SharedValue<number>;
  savedTranslateX: SharedValue<number>;
  savedTranslateY: SharedValue<number>;
  viewportWidth: SharedValue<number>;
  viewportHeight: SharedValue<number>;
  zoomPercent: number;
  minZoom: number;
  maxZoom: number;
  zoomStep: number;
  enableZoomMode: () => void;
  disableZoomMode: () => void;
  toggleZoomMode: () => void;
  resetZoom: () => void;
  setZoomScale: (val: number) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  syncZoomPercentFromGesture: (finalScale: number) => void;
  updateViewportSize: (width: number, height: number) => void;
}

export const ZoomContext = createContext<ZoomContextType>({
  isZoomMode: false,
  isZoomModeSV: { value: false } as SharedValue<boolean>,
  scale: { value: DEFAULT_ZOOM } as SharedValue<number>,
  savedScale: { value: DEFAULT_ZOOM } as SharedValue<number>,
  translateX: { value: 0 } as SharedValue<number>,
  translateY: { value: 0 } as SharedValue<number>,
  savedTranslateX: { value: 0 } as SharedValue<number>,
  savedTranslateY: { value: 0 } as SharedValue<number>,
  viewportWidth: { value: 0 } as SharedValue<number>,
  viewportHeight: { value: 0 } as SharedValue<number>,
  zoomPercent: 100,
  minZoom: MIN_ZOOM,
  maxZoom: MAX_ZOOM,
  zoomStep: ZOOM_STEP,
  enableZoomMode: () => {},
  disableZoomMode: () => {},
  toggleZoomMode: () => {},
  resetZoom: () => {},
  setZoomScale: () => {},
  zoomIn: () => {},
  zoomOut: () => {},
  syncZoomPercentFromGesture: () => {},
  updateViewportSize: () => {},
});

export const useZoom = () => useContext(ZoomContext);

export function ZoomProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const prevPathnameRef = useRef<string>(pathname);

  const isZoomModeSV = useSharedValue(false);
  const scale = useSharedValue(DEFAULT_ZOOM);
  const savedScale = useSharedValue(DEFAULT_ZOOM);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedTranslateX = useSharedValue(0);
  const savedTranslateY = useSharedValue(0);
  const viewportWidth = useSharedValue(0);
  const viewportHeight = useSharedValue(0);

  const [isZoomMode, setIsZoomMode] = useState<boolean>(false);
  const [zoomPercent, setZoomPercent] = useState<number>(100);
  const zoomPercentRef = useRef<number>(100);
  const isZoomModeRef = useRef<boolean>(false);

  useEffect(() => {
    zoomPercentRef.current = zoomPercent;
  }, [zoomPercent]);

  useEffect(() => {
    isZoomModeRef.current = isZoomMode;
  }, [isZoomMode]);

  const syncZoomPercentFromGesture = useCallback((finalScale: number) => {
    const clamped = Math.min(Math.max(finalScale, MIN_ZOOM), MAX_ZOOM);
    const percent = Math.round(clamped * 100);
    if (percent !== zoomPercentRef.current) {
      zoomPercentRef.current = percent;
      setZoomPercent(percent);
    }
  }, []);

  const updateViewportSize = useCallback(
    (width: number, height: number) => {
      if (width <= 0 || height <= 0) return;
      viewportWidth.value = width;
      viewportHeight.value = height;
      // Re-clamp existing translation on orientation / layout change
      const clampedX = clampTranslationValue(translateX.value, width, scale.value);
      const clampedY = clampTranslationValue(translateY.value, height, scale.value);
      translateX.value = clampedX;
      translateY.value = clampedY;
      savedTranslateX.value = clampedX;
      savedTranslateY.value = clampedY;
    },
    [viewportWidth, viewportHeight, translateX, translateY, savedTranslateX, savedTranslateY, scale],
  );

  // Smoothly reset zoom scale & translations back to 100%
  const resetZoom = useCallback(() => {
    scale.value = withTiming(DEFAULT_ZOOM, { duration: 220 });
    translateX.value = withTiming(0, { duration: 220 });
    translateY.value = withTiming(0, { duration: 220 });
    savedScale.value = DEFAULT_ZOOM;
    savedTranslateX.value = 0;
    savedTranslateY.value = 0;
    zoomPercentRef.current = 100;
    setZoomPercent(100);
  }, [scale, translateX, translateY, savedScale, savedTranslateX, savedTranslateY]);

  const enableZoomMode = useCallback(() => {
    isZoomModeSV.value = true;
    isZoomModeRef.current = true;
    setIsZoomMode(true);
  }, [isZoomModeSV]);

  const disableZoomMode = useCallback(() => {
    isZoomModeSV.value = false;
    isZoomModeRef.current = false;
    setIsZoomMode(false);
    resetZoom();
  }, [isZoomModeSV, resetZoom]);

  const toggleZoomMode = useCallback(() => {
    if (isZoomModeRef.current) {
      disableZoomMode();
    } else {
      enableZoomMode();
    }
  }, [disableZoomMode, enableZoomMode]);

  const setZoomScale = useCallback(
    (newScale: number) => {
      const clamped = clampScale(Math.round(newScale * 100) / 100);
      scale.value = withTiming(clamped, { duration: 200 });
      savedScale.value = clamped;

      if (clamped <= DEFAULT_ZOOM) {
        translateX.value = withTiming(0, { duration: 200 });
        translateY.value = withTiming(0, { duration: 200 });
        savedTranslateX.value = 0;
        savedTranslateY.value = 0;
      } else {
        const clampedX = clampTranslationValue(
          translateX.value,
          viewportWidth.value,
          clamped,
        );
        const clampedY = clampTranslationValue(
          translateY.value,
          viewportHeight.value,
          clamped,
        );
        translateX.value = withTiming(clampedX, { duration: 200 });
        translateY.value = withTiming(clampedY, { duration: 200 });
        savedTranslateX.value = clampedX;
        savedTranslateY.value = clampedY;
      }

      const percent = Math.round(clamped * 100);
      zoomPercentRef.current = percent;
      setZoomPercent(percent);
    },
    [
      scale,
      savedScale,
      translateX,
      translateY,
      savedTranslateX,
      savedTranslateY,
      viewportWidth,
      viewportHeight,
    ],
  );

  // Zoom In step (+0.1 / +10%)
  const zoomIn = useCallback(() => {
    const nextPercent = Math.min(
      Math.round((zoomPercentRef.current + 10) / 10) * 10,
      Math.round(MAX_ZOOM * 100),
    );
    setZoomScale(nextPercent / 100);
  }, [setZoomScale]);

  // Zoom Out step (-0.1 / -10%)
  const zoomOut = useCallback(() => {
    const nextPercent = Math.max(
      Math.round((zoomPercentRef.current - 10) / 10) * 10,
      Math.round(MIN_ZOOM * 100),
    );
    setZoomScale(nextPercent / 100);
  }, [setZoomScale]);

  // Automatically disable Zoom Mode and reset scale when navigating to another screen
  useEffect(() => {
    if (prevPathnameRef.current !== pathname) {
      prevPathnameRef.current = pathname;
      if (isZoomModeRef.current || scale.value !== DEFAULT_ZOOM) {
        isZoomModeSV.value = false;
        isZoomModeRef.current = false;
        setIsZoomMode(false);
        scale.value = DEFAULT_ZOOM;
        savedScale.value = DEFAULT_ZOOM;
        translateX.value = 0;
        translateY.value = 0;
        savedTranslateX.value = 0;
        savedTranslateY.value = 0;
        zoomPercentRef.current = 100;
        setZoomPercent(100);
      }
    }
  }, [
    pathname,
    isZoomModeSV,
    scale,
    savedScale,
    translateX,
    translateY,
    savedTranslateX,
    savedTranslateY,
  ]);

  const contextValue = useMemo<ZoomContextType>(
    () => ({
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
      zoomPercent,
      minZoom: MIN_ZOOM,
      maxZoom: MAX_ZOOM,
      zoomStep: ZOOM_STEP,
      enableZoomMode,
      disableZoomMode,
      toggleZoomMode,
      resetZoom,
      setZoomScale,
      zoomIn,
      zoomOut,
      syncZoomPercentFromGesture,
      updateViewportSize,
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
      viewportWidth,
      viewportHeight,
      zoomPercent,
      enableZoomMode,
      disableZoomMode,
      toggleZoomMode,
      resetZoom,
      setZoomScale,
      zoomIn,
      zoomOut,
      syncZoomPercentFromGesture,
      updateViewportSize,
    ],
  );

  return (
    <ZoomContext.Provider value={contextValue}>
      {children}
    </ZoomContext.Provider>
  );
}

import { Slot, usePathname, useRouter } from "expo-router";
import { StyleSheet, View, LogBox } from "react-native";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import React, { useMemo, useState, useEffect, useContext, useCallback } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import BottomNavbar from "../src/components/BottomNavbar";
import Navbar from "../src/components/Navbar";
import { ThemeProvider, useTheme } from "../src/context/ThemeContext";
import { AlarmProvider } from "../src/context/AlarmContext";
import { ProfitProvider } from "../src/context/ProfitContext";
import { AuthProvider, AuthContext } from "../src/context/AuthContext";
import { CollectorProvider } from "../src/context/CollectorContext";
import { ContractWorkerProvider } from "../src/context/ContractWorkerContext";
import { CustomerProvider } from "../src/context/CustomerContext";
import { DeliveryPartnerProvider } from "../src/context/DeliveryPartnerContext";
import { ExpenseProvider } from "../src/context/ExpenseContext";
import { ItemProvider } from "../src/context/ItemContext";
import { OrderProvider } from "../src/context/OrderContext";
import { PaymentProvider } from "../src/context/PaymentContext";
import { RawMaterialProvider } from "../src/context/RawMaterialContext";
import { RawMaterialSupplierProvider } from "../src/context/RawMaterialSupplierContext";
import { UserProvider } from "../src/context/UserContext";
import { WorkerProvider } from "../src/context/WorkerContext";
import { PopupProvider } from "../src/context/PopupContext";
import { ScrollProvider } from "../src/context/ScrollContext";
import { NotificationProvider } from "../src/context/NotificationContext";
import { ZoomProvider } from "../src/context/ZoomContext";
import ZoomControlPanel from "../src/components/ZoomControlPanel";
import ZoomableScreen from "../src/components/ZoomableScreen";
import { NetworkProvider, useNetwork } from "../src/context/NetworkContext";
import OfflineBanner from "../src/components/OfflineBanner";
import * as SplashScreen from "expo-splash-screen";
import { PremiumSplash } from "../src/components/PremiumSplash";
import AuthSplashScreen from "../src/screens/SplashScreen";

// Ignore harmless transient console logs from showing up in LogBox popup UI
LogBox.ignoreLogs([
  "Firestore shutting down",
  "Firestore has already been started",
  "BloomFilter error",
  "BloomFilterError",
  "[expo-notifications] Push notifications",
  "`expo-notifications` functionality is not fully supported",
]);

// Intercept Firestore shutting down and other transient errors to prevent red screen crashes in development
if (__DEV__) {
const originalConsoleError = console.error;
console.error = (...args) => {
  // Fast-path: check all string arguments so multi-arg loggers (e.g. @firebase/logger) aren't missed
  const stringPreview = args.filter((a) => typeof a === "string").join(" ");
  if (args.every((a) => typeof a === "string") &&
    !stringPreview.includes("Firestore") &&
    !stringPreview.includes("permissions") &&
    !stringPreview.includes("Permission") &&
    !stringPreview.includes("Failed migrating") &&
    !stringPreview.includes("Migration runner") &&
    !stringPreview.includes("Backend didn") &&
    !stringPreview.includes("offline mode") &&
    !stringPreview.includes("React state update") &&
    !stringPreview.includes("hasn't mounted")) {
    originalConsoleError(...args);
    return;
  }

  const message = args
    .map((arg) => {
      if (typeof arg === "string") return arg;
      if (arg instanceof Error) return arg.message;
      try {
        return JSON.stringify(arg);
      } catch {
        return String(arg);
      }
    })
    .join(" ");

  if (
    message.includes("Firestore shutting down") ||
    message.includes("Firestore has already been started") ||
    message.includes("is shutting down") ||
    message.includes("Missing or insufficient permissions") ||
    message.includes("Insufficient permissions") ||
    message.includes("Permission Denied") ||
    message.includes("Failed migrating") ||
    message.includes("Migration runner encountered error") ||
    message.includes("Could not reach Cloud Firestore backend") ||
    message.includes("Backend didn't respond within 10 seconds") ||
    message.includes("offline mode until it is able to successfully connect") ||
    message.includes("Can't perform a React state update") ||
    message.includes("component that hasn't mounted yet")
  ) {
    if (
      message.includes("Can't perform a React state update") ||
      message.includes("component that hasn't mounted yet")
    ) {
      // Suppress transient unmounted state update warning from fast reload or async hydration
      return;
    }
    // Suppress red screens for known transient/permission errors, especially on project switch
    if (
      message.includes("Missing or insufficient permissions") ||
      message.includes("Insufficient permissions") ||
      message.includes("Permission Denied")
    ) {
      console.log("[Firestore] Skipped operation due to missing permissions (user not logged in or rules locked):", message);
    } else if (
      message.includes("Could not reach Cloud Firestore backend") ||
      message.includes("Backend didn't respond within 10 seconds")
    ) {
      console.log("[Firestore] Operating in offline mode: client could not reach backend.");
    } else {
      console.warn("[Firebase-Intercepted-Error]", ...args);
    }
    return;
  }
  originalConsoleError(...args);
};

// Intercept console.warn to suppress BloomFilter warning pollution in Metro terminal logs
const originalConsoleWarn = console.warn;
console.warn = (...args) => {
  const message = args
    .map((arg) => {
      if (typeof arg === "string") return arg;
      if (arg instanceof Error) return arg.message;
      try {
        return JSON.stringify(arg);
      } catch {
        return String(arg);
      }
    })
    .join(" ");

  if (
    message.includes("BloomFilter error") ||
    message.includes("BloomFilterError") ||
    message.includes("[expo-notifications] Push notifications") ||
    message.includes("`expo-notifications` functionality is not fully supported")
  ) {
    return;
  }
  originalConsoleWarn(...args);
};
} // end __DEV__

// Prevent the native splash screen from auto-hiding to avoid black flicker
SplashScreen.preventAutoHideAsync().catch(() => {});

function AppContent() {
  const pathname = usePathname();
  const router = useRouter();
  const isAuthScreen = pathname === "/login" || pathname === "/signup" || pathname === "/forgot-password";
  const { theme } = useTheme();
  const { user, loading: authLoading } = useContext(AuthContext);
  const [showSplash, setShowSplash] = useState(true);

  const handleSplashFinish = useCallback(() => {
    setShowSplash(false);
  }, []);
  
  const styles = useMemo(() => getStyles(theme), [theme]);

  useEffect(() => {
    if (!authLoading && user && isAuthScreen) {
      router.replace("/");
    }
  }, [user, authLoading, isAuthScreen, router]);

  const checkBackgroundAutoBackup = async () => {
    try {
      const autoEnabled = await AsyncStorage.getItem("backup_auto_enabled");
      if (autoEnabled !== "true") return;

      const frequency = (await AsyncStorage.getItem("backup_auto_frequency")) || "weekly";
      const lastTs = await AsyncStorage.getItem("backup_last_auto_ts");

      const getIntervalMs = (freq) => {
        if (freq === "daily") return 24 * 60 * 60 * 1000;
        if (freq === "monthly") return 30 * 24 * 60 * 60 * 1000;
        return 7 * 24 * 60 * 60 * 1000; // default weekly
      };

      const intervalMs = getIntervalMs(frequency);
      const now = Date.now();

      if (!lastTs || now - parseInt(lastTs, 10) >= intervalMs) {
        const [firebaseModule, backupModule] = await Promise.all([
          import("../src/config/firebase"),
          import("../src/services/backupService"),
        ]);

        const config = firebaseModule.DEFAULT_FIREBASE_CONFIG;
        console.log("[AutoBackup] Starting silent background auto-backup...");
        const result = await backupModule.createDatabaseBackup(firebaseModule.db, config);
        if (result.success && result.backup) {
          console.log("[AutoBackup] Background auto-backup created successfully:", result.backup.fileName);
          await AsyncStorage.setItem("backup_last_auto_ts", String(now));
        } else {
          console.log("[AutoBackup] Background auto-backup check skipped or failed:", result.error || "no result");
        }
      }
    } catch (e) {
      console.log("[AutoBackup] Background auto-backup encountered error:", e.message || e);
    }
  };

  useEffect(() => {
    // Hide native splash screen once the custom animated splash mounts
    SplashScreen.hideAsync().catch(() => {});
    
    // Defer background auto backup check until 15s after startup and idle time
    const backupTimer = setTimeout(() => {
      const runBackup = () => {
        checkBackgroundAutoBackup().catch((err) => {
          console.log("[AutoBackup] Silent run failed:", err.message);
        });
      };

      if (typeof requestIdleCallback === "function") {
        requestIdleCallback(runBackup);
      } else {
        runBackup();
      }
    }, 15000);

    return () => clearTimeout(backupTimer);
  }, []);

  const { isOnline, wasOffline } = useNetwork();
  const showBanner = !isAuthScreen && (!isOnline || wasOffline);

  return (
    <View style={styles.container}>
      <StatusBar style={showBanner ? "light" : (theme.isDark ? "light" : "dark")} />
      {!isAuthScreen && <OfflineBanner />}
      {!isAuthScreen && <Navbar />}
      {!isAuthScreen && <ZoomControlPanel />}
      <View style={styles.content}>
        <ZoomableScreen>
          <Slot />
        </ZoomableScreen>
      </View>
      {!isAuthScreen && <BottomNavbar />}
      
      {showSplash && (
        <PremiumSplash onFinish={handleSplashFinish} />
      )}
    </View>
  );
}

function AppContentWithContexts() {
  const { user, loading: authLoading } = useContext(AuthContext);

  if (authLoading) {
    return <AuthSplashScreen />;
  }

  if (!user) {
    return <AppContent />;
  }

  return (
    <ItemProvider>
      <CustomerProvider>
        <DeliveryPartnerProvider>
          <CollectorProvider>
            <OrderProvider>
              <ExpenseProvider>
                <PaymentProvider>
                  <AlarmProvider>
                    <ProfitProvider>
                      <RawMaterialProvider>
                        <RawMaterialSupplierProvider>
                          <WorkerProvider>
                            <ContractWorkerProvider>
                              <NotificationProvider>
                                <AppContent />
                              </NotificationProvider>
                            </ContractWorkerProvider>
                          </WorkerProvider>
                        </RawMaterialSupplierProvider>
                      </RawMaterialProvider>
                    </ProfitProvider>
                  </AlarmProvider>
                </PaymentProvider>
              </ExpenseProvider>
            </OrderProvider>
          </CollectorProvider>
        </DeliveryPartnerProvider>
      </CustomerProvider>
    </ItemProvider>
  );
}

export default function Layout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <NetworkProvider>
          <ThemeProvider>
            <ScrollProvider>
              <ZoomProvider>
                <View style={{ flex: 1 }}>
                  <PopupProvider>
                    <AuthProvider>
                      <UserProvider>
                        <AppContentWithContexts />
                      </UserProvider>
                    </AuthProvider>
                  </PopupProvider>
                </View>
              </ZoomProvider>
            </ScrollProvider>
          </ThemeProvider>
        </NetworkProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const getStyles = (theme) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.bg.primary,
  },
  content: {
    flex: 1,
  },
});


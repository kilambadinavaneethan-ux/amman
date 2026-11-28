import React, { useState, useEffect, useCallback, useContext } from "react";
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  Pressable,
  RefreshControl,
  Alert,
  Modal,
  ActivityIndicator,
} from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MaterialIcons } from "@expo/vector-icons";
import Animated, { FadeInDown } from "react-native-reanimated";

import { useTheme } from "../../../app/context/ThemeContext";
import { UserContext } from "../../../app/context/UserContext";
import { auth } from "../../config/firebase";

// Import Custom components
import FirebaseStatusCard from "../../components/firebase/FirebaseStatusCard";
import DatabaseOverview from "../../components/firebase/DatabaseOverview";
import HealthCheckCard from "../../components/firebase/HealthCheckCard";
import StorageOverview from "../../components/firebase/StorageOverview";
import SyncStatusCard from "../../components/firebase/SyncStatusCard";
import SystemLogsCard from "../../components/firebase/SystemLogsCard";

// Import Services
import {
  getFirebaseConfigInfo,
  maskValue,
  getSystemLogs,
  clearSystemLogs,
  getLastSyncTime,
  checkConnectionStatus,
  pingFirestoreLatency,
  SystemLog,
  LatencyResult,
} from "../../services/firebase/firebaseConnectionService";
import { fetchDatabaseStats, DatabaseStats } from "../../services/firebase/firebaseStatsService";
import { listLocalBackups, listCloudBackups, formatFileSize } from "../../services/backupService";

export default function FirebaseManagementScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const { colors, shadows } = theme;

  // Connection & Config states
  const [connected, setConnected] = useState(true);
  const [firestoreOk, setFirestoreOk] = useState(true);
  const [storageOk, setStorageOk] = useState(true);
  const [authOk, setAuthOk] = useState(true);
  const [networkType, setNetworkType] = useState("unknown");
  const [lastSync, setLastSync] = useState("Loading...");
  const [latencyResult, setLatencyResult] = useState<LatencyResult | null>(null);
  const configInfo = getFirebaseConfigInfo();

  // Diagnostics & Logs states
  const [dbStats, setDbStats] = useState<DatabaseStats | null>(null);
  const [loadingStats, setLoadingStats] = useState(false);
  const [systemLogs, setSystemLogs] = useState<SystemLog[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  // Backup telemetry state
  const [lastBackupDate, setLastBackupDate] = useState("No backups created yet");
  const [lastBackupType, setLastBackupType] = useState("-");
  const [lastBackupStatus, setLastBackupStatus] = useState("-");
  const [localBackupsCount, setLocalBackupsCount] = useState(0);
  const [cloudBackupsCount, setCloudBackupsCount] = useState(0);

  // Profile Context & State
  const { profile, resetProfileDetails } = useContext(UserContext);
  const [resettingProfile, setResettingProfile] = useState(false);
  const [showResetProfileModal, setShowResetProfileModal] = useState(false);

  const currentUserEmail = auth.currentUser?.email || null;

  const handleResetProfileFromFirebase = async () => {
    setShowResetProfileModal(false);
    setResettingProfile(true);
    try {
      const ok = await resetProfileDetails();
      if (ok) {
        Alert.alert(
          "Profile Reset Completed",
          "Business profile details in Firebase Firestore have been successfully reset to \"SEKAR D\" & \"AMMAN HOLLOW BRICKS\"."
        );
        loadData(true);
      } else {
        Alert.alert("Reset Failed", "Failed to reset profile details in Firebase. Please check your connection.");
      }
    } catch (err: any) {
      Alert.alert("Error", err?.message || "An unexpected error occurred while resetting profile.");
    } finally {
      setResettingProfile(false);
    }
  };

  const loadBackupDetails = useCallback(async () => {
    try {
      const userId = auth.currentUser?.uid || "default_user";
      const [localList, cloudList] = await Promise.all([
        listLocalBackups(),
        listCloudBackups(userId),
      ]);

      setLocalBackupsCount(localList.length);
      setCloudBackupsCount(cloudList.length);

      if (localList.length > 0) {
        const latest = localList[0];
        const date = new Date(latest.modificationTime);
        setLastBackupDate(
          date.toLocaleDateString() +
            " " +
            date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) +
            ` (${formatFileSize(latest.size)})`
        );
        setLastBackupType(latest.name.endsWith(".json") ? "JSON Snapshot" : "CSV Spreadsheet");
        setLastBackupStatus("Active ✔");
      } else {
        setLastBackupDate("No local backups created yet");
        setLastBackupType("-");
        setLastBackupStatus("-");
      }
    } catch (e) {
      console.warn("Failed scanning backup telemetry:", e);
    }
  }, []);

  const loadData = useCallback(async (silent = false) => {
    if (!silent) {
      setLoadingStats(true);
    }

    try {
      // 1. Connection, Ping & Network Interface check
      const connection = await checkConnectionStatus();
      setConnected(connection.connected);
      setFirestoreOk(connection.firestore);
      setStorageOk(connection.storage);
      setAuthOk(connection.auth);
      setNetworkType(connection.networkType);

      const ping = await pingFirestoreLatency();
      setLatencyResult(ping);

      // 2. Fetch comprehensive 38-table stats
      const stats = await fetchDatabaseStats();
      setDbStats(stats);

      // 3. Load logs & Sync timestamp
      const logs = await getSystemLogs();
      setSystemLogs(logs);

      const syncTime = await getLastSyncTime();
      setLastSync(syncTime);

      // 4. Load local & cloud backup details
      await loadBackupDetails();
    } catch (err) {
      console.warn("Failed to load Firebase diagnostic stats:", err);
    } finally {
      setLoadingStats(false);
      setRefreshing(false);
    }
  }, [loadBackupDetails]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const onRefresh = () => {
    setRefreshing(true);
    loadData(true);
  };

  const handleClearLogs = async () => {
    Alert.alert("Clear System Logs", "Are you sure you want to clear the logs list?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Clear",
        style: "destructive",
        onPress: async () => {
          await clearSystemLogs();
          setSystemLogs([]);
        },
      },
    ]);
  };

  const handleHealthCheckCompleted = () => {
    loadData(true);
  };

  const handleSyncTimeUpdated = (newSyncTime: string) => {
    setLastSync(newSyncTime);
    loadData(true);
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.bg.primary }]}>
      {/* Header */}
      <View
        style={[
          styles.header,
          {
            paddingTop: Math.max(insets.top + 8, 16),
            backgroundColor: colors.bg.card,
            borderBottomColor: colors.border.subtle,
          },
        ]}
      >
        <Pressable style={styles.backButton} onPress={() => router.back()}>
          <MaterialIcons name="arrow-back" size={24} color={colors.text.primary} />
        </Pressable>
        <Text style={[styles.headerTitle, { color: colors.text.primary }]} numberOfLines={1}>
          Firebase Management
        </Text>
        <Pressable onPress={() => loadData(false)} style={styles.backButton}>
          <MaterialIcons name="refresh" size={22} color={colors.accent.primary} />
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom + 24, 32) },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.accent.primary]} />
        }
      >
        {/* Connection Status Card */}
        <Animated.View entering={FadeInDown.delay(100).duration(400)}>
          <FirebaseStatusCard
            connected={connected}
            projectName={configInfo.projectName}
            projectId={configInfo.projectId}
            appId={configInfo.appId}
            firestoreOk={firestoreOk}
            storageOk={storageOk}
            authOk={authOk}
            networkType={networkType}
            lastSync={lastSync}
            latencyResult={latencyResult}
            currentUserEmail={currentUserEmail}
          />
        </Animated.View>

        {/* Health Check Card */}
        <Animated.View entering={FadeInDown.delay(150).duration(400)}>
          <HealthCheckCard onCheckCompleted={handleHealthCheckCompleted} />
        </Animated.View>

        {/* Database Overview Card */}
        <Animated.View entering={FadeInDown.delay(200).duration(400)}>
          <DatabaseOverview stats={dbStats} loading={loadingStats} />
        </Animated.View>

        {/* Storage Overview Card */}
        <Animated.View entering={FadeInDown.delay(250).duration(400)}>
          <StorageOverview
            storageBucket={configInfo.storageBucket}
            storageOk={storageOk}
            cloudBackupsCount={cloudBackupsCount}
          />
        </Animated.View>

        {/* Sync Status Card */}
        <Animated.View entering={FadeInDown.delay(300).duration(400)}>
          <SyncStatusCard
            lastSync={lastSync}
            onSyncCompleted={handleSyncTimeUpdated}
            networkType={networkType}
          />
        </Animated.View>

        {/* Backup Status Card */}
        <Animated.View entering={FadeInDown.delay(350).duration(400)}>
          <View style={[styles.card, shadows.card, { backgroundColor: colors.bg.card, borderColor: colors.border.subtle }]}>
            <View style={styles.cardHeader}>
              <MaterialIcons name="cloud-download" size={24} color={colors.accent.primary} />
              <Text style={[styles.cardTitle, { color: colors.text.primary }]}>Backup Ecosystem Telemetry</Text>
            </View>
            <View style={[styles.divider, { backgroundColor: colors.border.subtle }]} />
            <View style={styles.backupGrid}>
              <View style={styles.backupRow}>
                <Text style={[styles.backupLabel, { color: colors.text.secondary }]}>Latest Snapshot:</Text>
                <Text style={[styles.backupValue, { color: colors.text.primary }]}>{lastBackupDate}</Text>
              </View>
              <View style={styles.backupRow}>
                <Text style={[styles.backupLabel, { color: colors.text.secondary }]}>Format:</Text>
                <Text style={[styles.backupValue, { color: colors.text.primary }]}>{lastBackupType}</Text>
              </View>
              <View style={styles.backupRow}>
                <Text style={[styles.backupLabel, { color: colors.text.secondary }]}>Local Storage:</Text>
                <Text style={[styles.backupValue, { color: colors.accent.success, fontWeight: "700" }]}>
                  {localBackupsCount} backup files on device
                </Text>
              </View>
              <View style={styles.backupRow}>
                <Text style={[styles.backupLabel, { color: colors.text.secondary }]}>Firebase Cloud:</Text>
                <Text style={[styles.backupValue, { color: colors.accent.primary, fontWeight: "700" }]}>
                  {cloudBackupsCount} cloud backups synced
                </Text>
              </View>
              <View style={styles.backupRow}>
                <Text style={[styles.backupLabel, { color: colors.text.secondary }]}>Health Status:</Text>
                <Text style={[styles.backupValue, { color: colors.accent.success }]}>{lastBackupStatus}</Text>
              </View>
            </View>
            <View style={[styles.divider, { backgroundColor: colors.border.subtle }]} />
            <View style={styles.backupActions}>
              <Pressable
                style={[styles.backupBtn, { backgroundColor: colors.accent.primary }]}
                onPress={() => router.push("/settings/data-management")}
              >
                <MaterialIcons name="storage" size={16} color="#FFFFFF" />
                <Text style={styles.backupBtnText}>Data Management</Text>
              </Pressable>
              <Pressable
                style={[styles.backupBtn, styles.backupBtnSecondary, { borderColor: colors.accent.primary }]}
                onPress={() => router.push("/settings/backup-restore")}
              >
                <MaterialIcons name="restore" size={16} color={colors.accent.primary} />
                <Text style={[styles.backupBtnText, { color: colors.accent.primary }]}>Backup Suite</Text>
              </Pressable>
            </View>
          </View>
        </Animated.View>

        {/* Profile & Business Data in Firebase Card */}
        <Animated.View entering={FadeInDown.delay(380).duration(400)}>
          <View style={[styles.card, shadows.card, { backgroundColor: colors.bg.card, borderColor: colors.border.subtle }]}>
            <View style={styles.cardHeader}>
              <MaterialIcons name="person-pin" size={24} color={colors.accent.primary} />
              <Text style={[styles.cardTitle, { color: colors.text.primary }]}>Profile & Business Data in Firebase</Text>
            </View>
            <View style={[styles.divider, { backgroundColor: colors.border.subtle }]} />
            <View style={styles.infoList}>
              <View style={styles.infoItem}>
                <Text style={[styles.infoLabel, { color: colors.text.secondary }]}>Registered Owner</Text>
                <Text style={[styles.infoValueText, { color: colors.text.primary }]}>{profile?.fullName || "SEKAR D"}</Text>
              </View>
              <View style={styles.infoItem}>
                <Text style={[styles.infoLabel, { color: colors.text.secondary }]}>Company / Business</Text>
                <Text style={[styles.infoValueText, { color: colors.text.primary }]}>{profile?.businessName || "AMMAN HOLLOW BRICKS"}</Text>
              </View>
              <View style={styles.infoItem}>
                <Text style={[styles.infoLabel, { color: colors.text.secondary }]}>Designation</Text>
                <Text style={[styles.infoValueText, { color: colors.text.primary }]}>
                  {typeof profile?.designation === "string" ? profile.designation : "Business Owner"}
                </Text>
              </View>
              <View style={styles.infoItem}>
                <Text style={[styles.infoLabel, { color: colors.text.secondary }]}>Firestore User UID</Text>
                <Text style={[styles.keySecretText, { color: colors.text.secondary }]} numberOfLines={1} ellipsizeMode="middle">
                  {auth.currentUser?.uid || "Local Session"}
                </Text>
              </View>
            </View>
            <View style={[styles.divider, { backgroundColor: colors.border.subtle }]} />
            <Pressable
              style={[styles.resetProfileBtn, { borderColor: colors.accent.danger, backgroundColor: `${colors.accent.danger}12` }]}
              onPress={() => setShowResetProfileModal(true)}
              disabled={resettingProfile}
            >
              {resettingProfile ? (
                <ActivityIndicator size="small" color={colors.accent.danger} />
              ) : (
                <>
                  <MaterialIcons name="restore" size={18} color={colors.accent.danger} />
                  <Text style={[styles.resetProfileBtnText, { color: colors.accent.danger }]}>
                    Reset Profile Details in Firebase
                  </Text>
                </>
              )}
            </Pressable>
          </View>
        </Animated.View>

        {/* Project Information Card */}
        <Animated.View entering={FadeInDown.delay(400).duration(400)}>
          <View style={[styles.card, shadows.card, { backgroundColor: colors.bg.card, borderColor: colors.border.subtle }]}>
            <View style={styles.cardHeader}>
              <MaterialIcons name="info" size={24} color={colors.accent.primary} />
              <Text style={[styles.cardTitle, { color: colors.text.primary }]}>Project Information</Text>
            </View>
            <View style={[styles.divider, { backgroundColor: colors.border.subtle }]} />
            <View style={styles.infoList}>
              <View style={styles.infoItem}>
                <Text style={[styles.infoLabel, { color: colors.text.secondary }]}>Project Name</Text>
                <Text style={[styles.infoValueText, { color: colors.text.primary }]}>{configInfo.projectName}</Text>
              </View>
              <View style={styles.infoItem}>
                <Text style={[styles.infoLabel, { color: colors.text.secondary }]}>Project ID</Text>
                <Text style={[styles.infoValueText, { color: colors.text.primary }]}>{configInfo.projectId}</Text>
              </View>
              {configInfo.databaseURL && (
                <View style={styles.infoItem}>
                  <Text style={[styles.infoLabel, { color: colors.text.secondary }]}>Database URL</Text>
                  <Text style={[styles.infoValueText, { color: colors.text.primary }]} numberOfLines={1} ellipsizeMode="middle">
                    {configInfo.databaseURL}
                  </Text>
                </View>
              )}
              <View style={styles.infoItem}>
                <Text style={[styles.infoLabel, { color: colors.text.secondary }]}>Auth Provider</Text>
                <Text style={[styles.infoValueText, { color: colors.text.primary }]}>{configInfo.authProvider}</Text>
              </View>
              <View style={styles.infoItem}>
                <Text style={[styles.infoLabel, { color: colors.text.secondary }]}>Region</Text>
                <Text style={[styles.infoValueText, { color: colors.text.primary }]}>{configInfo.region}</Text>
              </View>
              <View style={styles.infoItem}>
                <Text style={[styles.infoLabel, { color: colors.text.secondary }]}>SDK Version</Text>
                <Text style={[styles.infoValueText, { color: colors.text.primary }]}>{configInfo.sdkVersion}</Text>
              </View>
            </View>
          </View>
        </Animated.View>

        {/* Security Settings Card */}
        <Animated.View entering={FadeInDown.delay(450).duration(400)}>
          <View style={[styles.card, shadows.card, { backgroundColor: colors.bg.card, borderColor: colors.border.subtle }]}>
            <View style={styles.cardHeader}>
              <MaterialIcons name="security" size={24} color={colors.accent.primary} />
              <Text style={[styles.cardTitle, { color: colors.text.primary }]}>Security & Credentials</Text>
            </View>
            <View style={[styles.divider, { backgroundColor: colors.border.subtle }]} />
            <View style={styles.infoList}>
              <View style={styles.infoItem}>
                <Text style={[styles.infoLabel, { color: colors.text.secondary }]}>Firestore Connection</Text>
                <View style={[styles.secValueBadge, { backgroundColor: `${colors.accent.success}1C` }]}>
                  <MaterialIcons name="check-circle" size={14} color={colors.accent.success} />
                  <Text style={[styles.secValueBadgeText, { color: colors.accent.success }]}>Enabled</Text>
                </View>
              </View>
              <View style={styles.infoItem}>
                <Text style={[styles.infoLabel, { color: colors.text.secondary }]}>Auth Provider</Text>
                <View style={[styles.secValueBadge, { backgroundColor: `${colors.accent.success}1C` }]}>
                  <MaterialIcons name="check-circle" size={14} color={colors.accent.success} />
                  <Text style={[styles.secValueBadgeText, { color: colors.accent.success }]}>Enabled</Text>
                </View>
              </View>
              <View style={styles.infoItem}>
                <Text style={[styles.infoLabel, { color: colors.text.secondary }]}>Storage Gateway</Text>
                <View style={[styles.secValueBadge, { backgroundColor: `${colors.accent.success}1C` }]}>
                  <MaterialIcons name="check-circle" size={14} color={colors.accent.success} />
                  <Text style={[styles.secValueBadgeText, { color: colors.accent.success }]}>Enabled</Text>
                </View>
              </View>
              <View style={styles.infoItem}>
                <Text style={[styles.infoLabel, { color: colors.text.secondary }]}>Web API Key</Text>
                <Text style={[styles.keySecretText, { color: colors.text.secondary }]}>{maskValue(configInfo.apiKey)}</Text>
              </View>
            </View>
          </View>
        </Animated.View>

        {/* System Logs Card */}
        <Animated.View entering={FadeInDown.delay(500).duration(400)}>
          <SystemLogsCard logs={systemLogs} onClearLogs={handleClearLogs} />
        </Animated.View>
      </ScrollView>

      {/* Reset Profile Confirmation Modal */}
      <Modal
        visible={showResetProfileModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowResetProfileModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, { backgroundColor: colors.bg.card, borderColor: colors.border.subtle }]}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 8 }}>
              <MaterialIcons name="warning" size={24} color={colors.accent.danger} />
              <Text style={[styles.modalTitle, { color: colors.accent.danger }]}>
                Reset Profile in Firebase
              </Text>
            </View>
            <Text style={[styles.modalSub, { color: colors.text.secondary }]}>
              This will overwrite your profile document in Firebase Firestore with default settings:
            </Text>
            <View style={{ backgroundColor: colors.bg.primary, padding: 12, borderRadius: 10, marginBottom: 16 }}>
              <Text style={{ fontSize: 13, color: colors.text.secondary, marginBottom: 4 }}>
                • Owner Name: <Text style={{ fontWeight: "700", color: colors.text.primary }}>SEKAR D</Text>
              </Text>
              <Text style={{ fontSize: 13, color: colors.text.secondary, marginBottom: 4 }}>
                • Business Name: <Text style={{ fontWeight: "700", color: colors.text.primary }}>AMMAN HOLLOW BRICKS</Text>
              </Text>
              <Text style={{ fontSize: 13, color: colors.text.secondary, marginBottom: 4 }}>
                • Contacts, GSTIN & Address: <Text style={{ fontWeight: "700", color: colors.text.primary }}>Reset to Blank</Text>
              </Text>
              <Text style={{ fontSize: 13, color: colors.text.secondary }}>
                • Profile Photo / Logo: <Text style={{ fontWeight: "700", color: colors.text.primary }}>Cleared</Text>
              </Text>
            </View>
            <View style={styles.modalBtnRow}>
              <Pressable
                style={[styles.modalCancelBtn, { borderColor: colors.border.medium, backgroundColor: colors.bg.primary }]}
                onPress={() => setShowResetProfileModal(false)}
              >
                <Text style={[styles.modalCancelText, { color: colors.text.secondary }]}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.modalConfirmBtn, { backgroundColor: colors.accent.danger }]}
                onPress={handleResetProfileFromFirebase}
              >
                <Text style={styles.modalConfirmText}>Confirm Reset</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 14,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
  },
  backButton: {
    padding: 6,
  },
  headerTitle: {
    flex: 1,
    flexShrink: 1,
    textAlign: "center",
    fontSize: 18,
    fontWeight: "800",
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 32,
  },
  card: {
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: "700",
  },
  divider: {
    height: 1,
    marginVertical: 14,
  },
  backupGrid: {
    gap: 8,
  },
  backupRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  backupLabel: {
    fontSize: 13,
    fontWeight: "600",
  },
  backupValue: {
    fontSize: 13,
    fontWeight: "500",
  },
  backupActions: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 10,
  },
  backupBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 6,
  },
  backupBtnSecondary: {
    backgroundColor: "transparent",
    borderWidth: 1.5,
  },
  backupBtnText: {
    fontSize: 13,
    fontWeight: "700",
    color: "#FFFFFF",
  },
  infoList: {
    gap: 10,
  },
  infoItem: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  infoLabel: {
    flex: 1,
    flexShrink: 1,
    fontSize: 13,
    fontWeight: "600",
  },
  infoValueText: {
    fontSize: 13,
    fontWeight: "500",
    maxWidth: "60%",
    textAlign: "right",
  },
  secValueBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  secValueBadgeText: {
    fontSize: 12,
    fontWeight: "700",
  },
  keySecretText: {
    fontSize: 13,
    fontFamily: "monospace",
    fontWeight: "700",
  },
  resetProfileBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1.5,
    gap: 8,
  },
  resetProfileBtnText: {
    fontSize: 13,
    fontWeight: "700",
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.6)",
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
  },
  modalCard: {
    width: "92%",
    maxWidth: 400,
    borderRadius: 16,
    borderWidth: 1,
    padding: 20,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: "800",
  },
  modalSub: {
    fontSize: 13,
    marginTop: 6,
    marginBottom: 16,
    lineHeight: 18,
  },
  modalBtnRow: {
    flexDirection: "row",
    gap: 10,
  },
  modalCancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  modalCancelText: {
    fontSize: 14,
    fontWeight: "700",
  },
  modalConfirmBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  modalConfirmText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "700",
  },
});

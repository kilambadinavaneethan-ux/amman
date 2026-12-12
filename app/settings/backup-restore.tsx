import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  Modal,
  TextInput,
  ActivityIndicator,
  Alert,
  Switch,
  Animated,
  KeyboardAvoidingView,
} from "react-native";
import { useRouter } from "expo-router";
import { MaterialIcons } from "@expo/vector-icons";
import * as DocumentPicker from "expo-document-picker";
import * as Sharing from "expo-sharing";
import * as FileSystem from "expo-file-system/legacy";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { auth, db, currentConfig } from "../../src/config/firebase";
import AnimatedPage from "../../src/components/AnimatedPage";
import { BackButton } from "../../src/components/BackButton";
import ProtectedRoute from "../../src/components/ProtectedRoute";
import { useTheme } from "../../src/context/ThemeContext";
import { useResponsive } from "../../utils/responsive";

import {
  BACKUP_COLLECTIONS,
  BACKUP_CATEGORIES,
  DEFAULT_RETENTION_MAX,
  STORAGE_KEYS,
  LocalBackupFileInfo,
  CloudBackupFileInfo,
  BackupValidationResult,
  listLocalBackups,
  createFullBackup,
  exportCollectionsToCSV,
  validateBackupContent,
  restoreBackupData,
  deleteLocalBackupFile,
  pruneLocalBackups,
  uploadBackupToCloud,
  listCloudBackups,
  downloadCloudBackup,
  deleteCloudBackup,
  formatFileSize,
  formatDate,
  formatTime,
  logBackupActivity,
} from "../../src/services/backupService";

// ─── Component Types ────────────────────────────────────────────────────────

type ActiveTab = "local" | "cloud" | "automation";
type FrequencyOption = "daily" | "weekly" | "monthly";
type ExportFormat = "json" | "csv";

interface ProgressStep {
  label: string;
  status: "pending" | "active" | "done";
}

// ─── Main Component ──────────────────────────────────────────────────────────

function BackupRestoreScreen() {
  const { theme } = useTheme();
  const { colors, spacing } = theme;
  const { insets, kavBehavior, scrollBottomPadding } = useResponsive();
  const styles = useMemo(() => getStyles(theme), [theme]);
  const router = useRouter();

  // --- Active Tab ---
  const [activeTab, setActiveTab] = useState<ActiveTab>("local");

  // --- Local Backups State ---
  const [localBackups, setLocalBackups] = useState<LocalBackupFileInfo[]>([]);
  const [isLoadingLocal, setIsLoadingLocal] = useState(false);
  const [exportFormat, setExportFormat] = useState<ExportFormat>("json");
  const [selectedCollections, setSelectedCollections] = useState<Set<string>>(
    new Set(BACKUP_COLLECTIONS.map((c) => c.key))
  );
  const [scopeSearch, setScopeSearch] = useState("");
  const [inspectFile, setInspectFile] = useState<LocalBackupFileInfo | null>(null);

  // --- Cloud Storage State ---
  const [cloudBackups, setCloudBackups] = useState<CloudBackupFileInfo[]>([]);
  const [isLoadingCloud, setIsLoadingCloud] = useState(false);
  const [cloudActionInProgress, setCloudActionInProgress] = useState<string | null>(null);

  // --- Automation & Security State ---
  const [autoBackupEnabled, setAutoBackupEnabled] = useState(false);
  const [autoFrequency, setAutoFrequency] = useState<FrequencyOption>("weekly");
  const [retentionLimit, setRetentionLimit] = useState<number>(DEFAULT_RETENTION_MAX);
  const [pinEnabled, setPinEnabled] = useState(false);
  const [savedPin, setSavedPin] = useState("");

  // --- Progress Modal ---
  const [showProgress, setShowProgress] = useState(false);
  const [progressSteps, setProgressSteps] = useState<ProgressStep[]>([]);
  const [progressTitle, setProgressTitle] = useState("");
  const [progressMessage, setProgressMessage] = useState("");
  const [progressDone, setProgressDone] = useState(false);
  const [progressError, setProgressError] = useState("");

  // --- PIN Modal ---
  const [showPinModal, setShowPinModal] = useState(false);
  const [pinInput, setPinInput] = useState("");
  const [pinAction, setPinAction] = useState<"setup" | "verify-backup" | "verify-restore" | "disable">("setup");
  const [pinConfirm, setPinConfirm] = useState("");
  const [pinStep, setPinStep] = useState<"enter" | "confirm">("enter");
  const [pendingActionAfterPin, setPendingActionAfterPin] = useState<(() => void) | null>(null);

  // --- Restore Confirmation Modal ---
  const [showRestoreConfirm, setShowRestoreConfirm] = useState(false);
  const [pendingValidation, setPendingValidation] = useState<BackupValidationResult | null>(null);
  const [restoreMode, setRestoreMode] = useState<"merge" | "replace">("merge");
  const [restoreSelectedKeys, setRestoreSelectedKeys] = useState<string[]>([]);
  const [restoreSourceFileName, setRestoreSourceFileName] = useState("");

  // --- Animations ---
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const progressFadeAnim = useRef(new Animated.Value(0)).current;

  // --- Selection Helpers ---
  const allSelected = selectedCollections.size === BACKUP_COLLECTIONS.length;

  const toggleCollection = (key: string) => {
    setSelectedCollections((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleAllCollections = () => {
    if (allSelected) {
      setSelectedCollections(new Set());
    } else {
      setSelectedCollections(new Set(BACKUP_COLLECTIONS.map((c) => c.key)));
    }
  };

  const toggleCategory = (keys: string[]) => {
    setSelectedCollections((prev) => {
      const next = new Set(prev);
      const allIn = keys.every((k) => next.has(k));
      if (allIn) keys.forEach((k) => next.delete(k));
      else keys.forEach((k) => next.add(k));
      return next;
    });
  };

  // --- Lifecycle & Initialization ---
  useEffect(() => {
    loadSettings();
    refreshLocalBackups();
  }, []);

  useEffect(() => {
    if (activeTab === "cloud") {
      refreshCloudBackups();
    }
  }, [activeTab]);

  useEffect(() => {
    if (showProgress) {
      Animated.timing(progressFadeAnim, { toValue: 1, duration: 250, useNativeDriver: true }).start();
    } else {
      progressFadeAnim.setValue(0);
    }
  }, [showProgress]);

  useEffect(() => {
    if (showProgress && !progressDone && !progressError) {
      const loop = Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, { toValue: 0.45, duration: 550, useNativeDriver: true }),
          Animated.timing(pulseAnim, { toValue: 1, duration: 550, useNativeDriver: true }),
        ])
      );
      loop.start();
      return () => loop.stop();
    } else {
      pulseAnim.setValue(1);
    }
  }, [showProgress, progressDone, progressError]);

  // --- Settings Persistence ---
  const loadSettings = async () => {
    try {
      const [autoEnabled, freq, pinOn, pin, retention] = await Promise.all([
        AsyncStorage.getItem(STORAGE_KEYS.autoBackupEnabled),
        AsyncStorage.getItem(STORAGE_KEYS.autoBackupFrequency),
        AsyncStorage.getItem(STORAGE_KEYS.pinEnabled),
        AsyncStorage.getItem(STORAGE_KEYS.pinValue),
        AsyncStorage.getItem(STORAGE_KEYS.retentionLimit),
      ]);
      if (autoEnabled === "true") setAutoBackupEnabled(true);
      if (freq) setAutoFrequency(freq as FrequencyOption);
      if (pinOn === "true") setPinEnabled(true);
      if (pin) setSavedPin(pin);
      if (retention) setRetentionLimit(parseInt(retention, 10));
    } catch (_e) {
      // ignore
    }
  };

  const saveAutoBackupSettings = async (enabled: boolean, freq: FrequencyOption) => {
    try {
      await AsyncStorage.setItem(STORAGE_KEYS.autoBackupEnabled, String(enabled));
      await AsyncStorage.setItem(STORAGE_KEYS.autoBackupFrequency, freq);
    } catch (_e) {
      // ignore
    }
  };

  const saveRetentionLimit = async (limit: number) => {
    setRetentionLimit(limit);
    try {
      await AsyncStorage.setItem(STORAGE_KEYS.retentionLimit, String(limit));
      await pruneLocalBackups(limit);
      refreshLocalBackups();
    } catch (_e) {
      // ignore
    }
  };

  // --- Data Loading ---
  const refreshLocalBackups = async () => {
    setIsLoadingLocal(true);
    const list = await listLocalBackups();
    setLocalBackups(list);
    setIsLoadingLocal(false);
  };

  const refreshCloudBackups = async () => {
    const userId = auth.currentUser?.uid || "default_user";
    setIsLoadingCloud(true);
    const list = await listCloudBackups(userId);
    setCloudBackups(list);
    setIsLoadingCloud(false);
  };

  // --- Progress Modal Helpers ---
  const updateStep = (steps: ProgressStep[], index: number, status: "active" | "done"): ProgressStep[] => {
    return steps.map((s, i) => {
      if (i === index) return { ...s, status };
      if (i < index) return { ...s, status: "done" };
      return s;
    });
  };

  // ─── Actions: Create Backup ────────────────────────────────────────────────

  const handleInitiateCreateBackup = () => {
    if (pinEnabled && savedPin) {
      setPinAction("verify-backup");
      setPinInput("");
      setPinStep("enter");
      setPendingActionAfterPin(() => () => executeCreateBackup());
      setShowPinModal(true);
      return;
    }
    executeCreateBackup();
  };

  const executeCreateBackup = async () => {
    const steps: ProgressStep[] = [
      { label: "Preparing Collections & Preferences...", status: "active" },
      { label: "Exporting Firestore Tables...", status: "pending" },
      { label: "Encrypting & Writing Snapshot...", status: "pending" },
      { label: "Completed Successfully ✔", status: "pending" },
    ];
    setProgressSteps(steps);
    setProgressTitle(exportFormat === "csv" ? "Exporting CSV Report" : "Creating Database Backup");
    setProgressMessage("");
    setProgressDone(false);
    setProgressError("");
    setShowProgress(true);

    try {
      if (exportFormat === "csv") {
        const res = await exportCollectionsToCSV(
          db,
          Array.from(selectedCollections),
          (step, _total, msg) => {
            setProgressSteps((prev) => updateStep(prev, Math.min(step - 1, 3), "active"));
            setProgressMessage(msg);
          }
        );
        if (!res.success) throw new Error(res.error);
      } else {
        const res = await createFullBackup({
          dbInstance: db,
          selectedCollectionKeys: Array.from(selectedCollections),
          pin: pinEnabled && savedPin ? savedPin : undefined,
          onProgress: (step, _total, msg) => {
            setProgressSteps((prev) => updateStep(prev, Math.min(step - 1, 3), "active"));
            setProgressMessage(msg);
          },
        });
        if (!res.success) throw new Error(res.error);
      }

      setProgressSteps((prev) => prev.map((s) => ({ ...s, status: "done" })));
      setProgressDone(true);
      refreshLocalBackups();
    } catch (err: any) {
      setProgressError(err?.message || "Failed to complete operation.");
    }
  };

  // ─── Actions: Restore Flow ─────────────────────────────────────────────────

  const handleInitiateRestorePicker = async () => {
    try {
      const pickerResult = await DocumentPicker.getDocumentAsync({
        type: ["application/json", "application/octet-stream", "text/json", "text/plain"],
        copyToCacheDirectory: true,
      });

      if (pickerResult.canceled || !pickerResult.assets || pickerResult.assets.length === 0) {
        return;
      }

      const file = pickerResult.assets[0];
      const rawContent = await FileSystem.readAsStringAsync(file.uri, {
        encoding: FileSystem.EncodingType.UTF8,
      });
      processContentForRestore(rawContent, file.name);
    } catch (err: any) {
      Alert.alert("Picker Error", err?.message || "Could not read selected file.");
    }
  };

  const handleRestoreFromFile = async (fileInfo: LocalBackupFileInfo) => {
    try {
      const rawContent = await FileSystem.readAsStringAsync(fileInfo.uri, {
        encoding: FileSystem.EncodingType.UTF8,
      });
      processContentForRestore(rawContent, fileInfo.name);
    } catch (err: any) {
      Alert.alert("Read Error", err?.message || "Could not read backup file from disk.");
    }
  };

  const processContentForRestore = (rawContent: string, fileName: string) => {
    if (pinEnabled && savedPin) {
      setPinAction("verify-restore");
      setPinInput("");
      setPinStep("enter");
      setPendingActionAfterPin(() => () => {
        validateAndShowRestoreModal(rawContent, fileName, savedPin);
      });
      setShowPinModal(true);
      return;
    }

    validateAndShowRestoreModal(rawContent, fileName);
  };

  const validateAndShowRestoreModal = (rawContent: string, fileName: string, pin?: string) => {
    const validation = validateBackupContent(rawContent, pin);

    if (!validation.valid) {
      Alert.alert("Invalid Backup", validation.message);
      return;
    }

    setPendingValidation(validation);
    setRestoreSelectedKeys(validation.collectionsFound);
    setRestoreSourceFileName(fileName);
    setRestoreMode("merge");
    setInspectFile(null);
    setShowRestoreConfirm(true);
  };

  const executeRestore = async () => {
    setShowRestoreConfirm(false);
    if (!pendingValidation?.parsedData) return;

    const steps: ProgressStep[] = [
      { label: "Validating Backup Format...", status: "active" },
      { label: restoreMode === "replace" ? "Clearing Existing Tables..." : "Preparing Upsert...", status: "pending" },
      { label: "Restoring Records into Firestore...", status: "pending" },
      { label: "Completed Successfully ✔", status: "pending" },
    ];
    setProgressSteps(steps);
    setProgressTitle(restoreMode === "replace" ? "Restoring (Clean Replace)" : "Restoring (Smart Merge)");
    setProgressMessage("");
    setProgressDone(false);
    setProgressError("");
    setShowProgress(true);

    try {
      const res = await restoreBackupData({
        dbInstance: db,
        backupData: pendingValidation.parsedData,
        mode: restoreMode,
        selectedCollectionKeys: restoreSelectedKeys,
        onProgress: (step, _total, msg) => {
          setProgressSteps((prev) => updateStep(prev, Math.min(step - 1, 3), "active"));
          setProgressMessage(msg);
        },
      });

      if (!res.success) {
        throw new Error(res.error || "Restoration encountered an error.");
      }

      setProgressSteps((prev) => prev.map((s) => ({ ...s, status: "done" })));
      setProgressDone(true);
      setPendingValidation(null);
    } catch (err: any) {
      setProgressError(err?.message || "Restoration failed.");
    }
  };

  // ─── Actions: Cloud Storage Sync ──────────────────────────────────────────

  const handleUploadLocalToCloud = async (fileInfo: LocalBackupFileInfo) => {
    const userId = auth.currentUser?.uid || "default_user";
    setCloudActionInProgress(fileInfo.name);

    try {
      const res = await uploadBackupToCloud(fileInfo.uri, fileInfo.name, userId);
      setCloudActionInProgress(null);
      if (res.success) {
        Alert.alert("Cloud Upload Complete", `"${fileInfo.name}" has been synced to Firebase Storage.`);
        refreshCloudBackups();
      } else {
        Alert.alert("Upload Failed", res.error || "Could not upload backup to cloud.");
      }
    } catch (err: any) {
      setCloudActionInProgress(null);
      Alert.alert("Upload Error", err?.message || "Failed to upload file to cloud.");
    }
  };

  const handleDownloadCloudBackup = async (cloudFile: CloudBackupFileInfo) => {
    setCloudActionInProgress(cloudFile.name);
    try {
      const res = await downloadCloudBackup(cloudFile.fullPath, cloudFile.name);
      setCloudActionInProgress(null);
      if (res.success) {
        Alert.alert("Download Complete", `"${cloudFile.name}" downloaded to local storage.`);
        refreshLocalBackups();
      } else {
        Alert.alert("Download Failed", res.error || "Could not download file.");
      }
    } catch (err: any) {
      setCloudActionInProgress(null);
      Alert.alert("Error", err?.message || "Failed to download backup.");
    }
  };

  const handleRestoreDirectFromCloud = async (cloudFile: CloudBackupFileInfo) => {
    setCloudActionInProgress(cloudFile.name);
    try {
      const res = await downloadCloudBackup(cloudFile.fullPath, cloudFile.name);
      setCloudActionInProgress(null);
      if (res.success && res.localUri) {
        const rawContent = await FileSystem.readAsStringAsync(res.localUri, {
          encoding: FileSystem.EncodingType.UTF8,
        });
        processContentForRestore(rawContent, cloudFile.name);
      } else {
        Alert.alert("Error", res.error || "Could not fetch cloud backup for restore.");
      }
    } catch (err: any) {
      setCloudActionInProgress(null);
      Alert.alert("Error", err?.message || "Could not restore cloud backup.");
    }
  };

  const handleDeleteCloudFile = (cloudFile: CloudBackupFileInfo) => {
    Alert.alert("Delete Cloud Backup", `Delete "${cloudFile.name}" from Firebase Storage?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          setCloudActionInProgress(cloudFile.name);
          const res = await deleteCloudBackup(cloudFile.fullPath);
          setCloudActionInProgress(null);
          if (res.success) {
            refreshCloudBackups();
          } else {
            Alert.alert("Error", res.error || "Failed to delete cloud backup.");
          }
        },
      },
    ]);
  };

  // ─── Actions: Local Management ────────────────────────────────────────────

  const handleShareFile = async (fileInfo: LocalBackupFileInfo) => {
    try {
      const available = await Sharing.isAvailableAsync();
      if (!available) {
        Alert.alert("Sharing Unavailable", "Sharing is not supported on this device.");
        return;
      }
      await Sharing.shareAsync(fileInfo.uri, {
        mimeType: fileInfo.name.endsWith(".csv") ? "text/csv" : "application/json",
        dialogTitle: "Share Business Backup",
      });
    } catch (_e: any) {
      // ignore
    }
  };

  const handleDeleteLocalFile = (fileInfo: LocalBackupFileInfo) => {
    Alert.alert("Delete Backup", `Delete "${fileInfo.name}" from this device?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          await deleteLocalBackupFile(fileInfo.uri);
          await logBackupActivity("cleanup", "Deleted Backup File", `Removed ${fileInfo.name}`);
          setInspectFile(null);
          refreshLocalBackups();
        },
      },
    ]);
  };

  const handlePruneMaintenance = async () => {
    const deletedCount = await pruneLocalBackups(retentionLimit);
    await logBackupActivity("cleanup", "Pruned Old Backups", `Removed ${deletedCount} files`);
    refreshLocalBackups();
    Alert.alert(
      "Cleanup Complete",
      deletedCount > 0
        ? `Cleaned up ${deletedCount} old backup files. Keeping latest ${retentionLimit}.`
        : `Already optimized! Found ${localBackups.length} backups (within limit of ${retentionLimit}).`
    );
  };

  // ─── PIN Handlers ──────────────────────────────────────────────────────────

  const handlePinSubmit = async () => {
    if (pinAction === "setup") {
      if (pinStep === "enter") {
        if (pinInput.length < 4) {
          Alert.alert("Invalid PIN", "PIN must be at least 4 digits.");
          return;
        }
        setPinConfirm(pinInput);
        setPinInput("");
        setPinStep("confirm");
        return;
      }
      if (pinInput !== pinConfirm) {
        Alert.alert("PIN Mismatch", "PINs do not match. Try again.");
        setPinInput("");
        setPinStep("enter");
        setPinConfirm("");
        return;
      }
      await AsyncStorage.setItem(STORAGE_KEYS.pinEnabled, "true");
      await AsyncStorage.setItem(STORAGE_KEYS.pinValue, pinInput);
      setPinEnabled(true);
      setSavedPin(pinInput);
      setShowPinModal(false);
      setPinInput("");
      setPinConfirm("");
      Alert.alert("PIN Protection Active", "Your backup encryption PIN has been enabled.");
    } else if (pinAction === "disable") {
      if (pinInput !== savedPin) {
        Alert.alert("Wrong PIN", "Incorrect PIN code.");
        setPinInput("");
        return;
      }
      await AsyncStorage.setItem(STORAGE_KEYS.pinEnabled, "false");
      await AsyncStorage.removeItem(STORAGE_KEYS.pinValue);
      setPinEnabled(false);
      setSavedPin("");
      setShowPinModal(false);
      setPinInput("");
      Alert.alert("PIN Disabled", "Backup PIN encryption has been deactivated.");
    } else if (pinAction === "verify-backup" || pinAction === "verify-restore") {
      if (pinInput !== savedPin) {
        Alert.alert("Wrong PIN", "Incorrect PIN code entered.");
        setPinInput("");
        return;
      }
      setShowPinModal(false);
      setPinInput("");
      const action = pendingActionAfterPin;
      setPendingActionAfterPin(null);
      if (action) action();
    }
  };

  const handlePinToggle = (val: boolean) => {
    if (val) {
      setPinAction("setup");
      setPinInput("");
      setPinStep("enter");
      setPinConfirm("");
      setShowPinModal(true);
    } else {
      setPinAction("disable");
      setPinInput("");
      setPinStep("enter");
      setShowPinModal(true);
    }
  };

  // Scope filter calculation
  const filteredScopeCategories = useMemo(() => {
    if (!scopeSearch.trim()) return BACKUP_CATEGORIES;
    const q = scopeSearch.toLowerCase().trim();
    return BACKUP_CATEGORIES.map((cat) => {
      const matchingKeys = cat.keys.filter((key) => {
        const col = BACKUP_COLLECTIONS.find((c) => c.key === key);
        return (
          cat.name.toLowerCase().includes(q) ||
          col?.label.toLowerCase().includes(q) ||
          col?.collectionName.toLowerCase().includes(q)
        );
      });
      return { ...cat, keys: matchingKeys };
    }).filter((cat) => cat.keys.length > 0);
  }, [scopeSearch]);

  // ─── RENDER ────────────────────────────────────────────────────────────────

  return (
    <ProtectedRoute>
      <AnimatedPage>
        {/* ── File Inspector Modal ── */}
        <Modal
          visible={inspectFile !== null}
          transparent
          animationType="slide"
          onRequestClose={() => setInspectFile(null)}
        >
          <KeyboardAvoidingView behavior={kavBehavior} style={{ flex: 1 }}>
            <View style={styles.modalBg}>
              <View style={styles.inspectModal}>
                <View style={styles.modalHeader}>
                  <MaterialIcons
                    name={inspectFile?.name.endsWith(".csv") ? "table-chart" : "insert-drive-file"}
                    size={26}
                    color={colors.accent.primary}
                  />
                  <Text style={styles.modalTitle} numberOfLines={1}>
                    {inspectFile?.name}
                  </Text>
                  <Pressable style={styles.modalCloseBtn} onPress={() => setInspectFile(null)}>
                    <MaterialIcons name="close" size={22} color={colors.text.secondary} />
                  </Pressable>
                </View>

                <View style={styles.inspectDetailsCard}>
                  <View style={styles.inspectDetailRow}>
                    <Text style={styles.inspectDetailLabel}>Format:</Text>
                    <Text style={[styles.inspectDetailValue, { color: colors.accent.primary }]}>
                      {inspectFile?.name.endsWith(".csv") ? "CSV Spreadsheet Report" : "Full JSON Snapshot"}
                    </Text>
                  </View>
                  <View style={styles.inspectDetailRow}>
                    <Text style={styles.inspectDetailLabel}>File Size:</Text>
                    <Text style={styles.inspectDetailValue}>
                      {inspectFile ? formatFileSize(inspectFile.size) : "-"}
                    </Text>
                  </View>
                  <View style={styles.inspectDetailRow}>
                    <Text style={styles.inspectDetailLabel}>Created On:</Text>
                    <Text style={styles.inspectDetailValue}>
                      {inspectFile ? formatDate(inspectFile.modificationTime) : "-"}
                    </Text>
                  </View>
                  <View style={styles.inspectDetailRow}>
                    <Text style={styles.inspectDetailLabel}>Created At:</Text>
                    <Text style={styles.inspectDetailValue}>
                      {inspectFile ? formatTime(inspectFile.modificationTime) : "-"}
                    </Text>
                  </View>
                </View>

                <View style={styles.inspectActionsGrid}>
                  {!inspectFile?.name.endsWith(".csv") && (
                    <Pressable
                      style={[styles.inspectBtn, { backgroundColor: colors.accent.success }]}
                      onPress={() => {
                        const f = inspectFile;
                        setInspectFile(null);
                        if (f) handleRestoreFromFile(f);
                      }}
                    >
                      <MaterialIcons name="restore" size={18} color="#fff" />
                      <Text style={styles.inspectBtnText}>Restore File</Text>
                    </Pressable>
                  )}

                  <Pressable
                    style={[styles.inspectBtn, { backgroundColor: colors.accent.primary }]}
                    onPress={() => {
                      const f = inspectFile;
                      if (f) handleUploadLocalToCloud(f);
                    }}
                  >
                    <MaterialIcons name="cloud-upload" size={18} color="#fff" />
                    <Text style={styles.inspectBtnText}>Sync to Cloud</Text>
                  </Pressable>

                  <Pressable
                    style={[styles.inspectBtn, { backgroundColor: colors.bg.primary, borderWidth: 1, borderColor: colors.border.subtle }]}
                    onPress={() => {
                      const f = inspectFile;
                      if (f) handleShareFile(f);
                    }}
                  >
                    <MaterialIcons name="share" size={18} color={colors.text.primary} />
                    <Text style={[styles.inspectBtnText, { color: colors.text.primary }]}>Share File</Text>
                  </Pressable>

                  <Pressable
                    style={[styles.inspectBtn, { backgroundColor: `${colors.accent.danger}15`, borderWidth: 1, borderColor: colors.accent.danger }]}
                    onPress={() => {
                      const f = inspectFile;
                      if (f) handleDeleteLocalFile(f);
                    }}
                  >
                    <MaterialIcons name="delete-outline" size={18} color={colors.accent.danger} />
                    <Text style={[styles.inspectBtnText, { color: colors.accent.danger }]}>Delete File</Text>
                  </Pressable>
                </View>
              </View>
            </View>
          </KeyboardAvoidingView>
        </Modal>

        {/* ── Progress Modal ── */}
        <Modal
          visible={showProgress}
          transparent
          animationType="fade"
          onRequestClose={() => {
            if (progressDone || progressError) setShowProgress(false);
          }}
        >
          <Animated.View style={[styles.modalBg, { opacity: progressFadeAnim }]}>
            <View style={styles.progressModal}>
              <View style={styles.progressIconWrap}>
                {progressDone ? (
                  <MaterialIcons name="check-circle" size={48} color={colors.accent.success} />
                ) : progressError ? (
                  <MaterialIcons name="error" size={48} color={colors.accent.danger} />
                ) : (
                  <ActivityIndicator size="large" color={colors.accent.primary} />
                )}
              </View>
              <Text style={styles.progressTitle}>{progressTitle}</Text>
              {progressMessage ? <Text style={styles.progressSubMessage}>{progressMessage}</Text> : null}

              <View style={styles.stepsContainer}>
                {progressSteps.map((step, idx) => (
                  <View key={idx} style={styles.stepRow}>
                    <View
                      style={[
                        styles.stepDot,
                        step.status === "done" && { backgroundColor: colors.accent.success },
                        step.status === "active" && { backgroundColor: colors.accent.primary },
                      ]}
                    >
                      {step.status === "done" && <MaterialIcons name="check" size={10} color="#fff" />}
                    </View>
                    <Animated.Text
                      style={[
                        styles.stepLabel,
                        step.status === "done" && { color: colors.accent.success, fontWeight: "700" },
                        step.status === "active" && { color: colors.text.primary, opacity: pulseAnim, fontWeight: "600" },
                      ]}
                    >
                      {step.label}
                    </Animated.Text>
                  </View>
                ))}
              </View>

              {progressError ? <Text style={styles.progressErrorText}>{progressError}</Text> : null}

              {(progressDone || progressError) && (
                <Pressable
                  style={[
                    styles.progressCloseBtn,
                    progressError ? { backgroundColor: colors.accent.danger } : { backgroundColor: colors.accent.success },
                  ]}
                  onPress={() => setShowProgress(false)}
                >
                  <Text style={styles.progressCloseBtnText}>{progressError ? "Close" : "Done"}</Text>
                </Pressable>
              )}
            </View>
          </Animated.View>
        </Modal>

        {/* ── Restore Confirmation & Selective Modal ── */}
        <Modal
          visible={showRestoreConfirm}
          transparent
          animationType="slide"
          onRequestClose={() => setShowRestoreConfirm(false)}
        >
          <KeyboardAvoidingView behavior={kavBehavior} style={{ flex: 1 }}>
            <View style={styles.modalBg}>
              <View style={styles.restoreConfirmModal}>
                <View style={styles.modalHeader}>
                  <MaterialIcons name="settings-backup-restore" size={26} color={colors.accent.warning} />
                  <Text style={styles.modalTitle}>Restore Database</Text>
                  <Pressable style={styles.modalCloseBtn} onPress={() => setShowRestoreConfirm(false)}>
                    <MaterialIcons name="close" size={22} color={colors.text.secondary} />
                  </Pressable>
                </View>

                <Text style={styles.restoreFileHeaderName} numberOfLines={1}>
                  Source: {restoreSourceFileName}
                </Text>

                {/* Checksum & Integrity Badge */}
                {pendingValidation && (
                  <View
                    style={[
                      styles.integrityBadge,
                      pendingValidation.checksumStatus === "match" && {
                        backgroundColor: `${colors.accent.success}18`,
                        borderColor: colors.accent.success,
                      },
                      pendingValidation.checksumStatus === "legacy_missing" && {
                        backgroundColor: `${colors.accent.warning}18`,
                        borderColor: colors.accent.warning,
                      },
                      pendingValidation.checksumStatus === "mismatch" && {
                        backgroundColor: `${colors.accent.danger}18`,
                        borderColor: colors.accent.danger,
                      },
                    ]}
                  >
                    <MaterialIcons
                      name={
                        pendingValidation.checksumStatus === "match"
                          ? "verified-user"
                          : pendingValidation.checksumStatus === "legacy_missing"
                          ? "info"
                          : "warning"
                      }
                      size={18}
                      color={
                        pendingValidation.checksumStatus === "match"
                          ? colors.accent.success
                          : pendingValidation.checksumStatus === "legacy_missing"
                          ? colors.accent.warning
                          : colors.accent.danger
                      }
                    />
                    <Text
                      style={[
                        styles.integrityBadgeText,
                        pendingValidation.checksumStatus === "match" && { color: colors.accent.success },
                        pendingValidation.checksumStatus === "legacy_missing" && { color: colors.accent.warning },
                        pendingValidation.checksumStatus === "mismatch" && { color: colors.accent.danger },
                      ]}
                    >
                      {pendingValidation.checksumStatus === "match"
                        ? "Integrity Verified: Cryptographic Checksum Matches ✔"
                        : pendingValidation.checksumStatus === "legacy_missing"
                        ? "Legacy Backup: Checksum Not Embedded (Standard Format)"
                        : "Warning: Checksum Mismatch (File may be modified)"}
                    </Text>
                  </View>
                )}

                {/* Restore Mode Selector: Smart Merge vs Clean Replace */}
                <View style={styles.restoreModeContainer}>
                  <Pressable
                    style={[
                      styles.restoreModeCard,
                      restoreMode === "merge" && {
                        borderColor: colors.accent.primary,
                        backgroundColor: `${colors.accent.primary}0C`,
                      },
                    ]}
                    onPress={() => setRestoreMode("merge")}
                  >
                    <MaterialIcons
                      name="merge-type"
                      size={20}
                      color={restoreMode === "merge" ? colors.accent.primary : colors.text.muted}
                    />
                    <View style={{ flex: 1, marginLeft: 8 }}>
                      <Text
                        style={[
                          styles.restoreModeTitle,
                          restoreMode === "merge" && { color: colors.accent.primary },
                        ]}
                      >
                        Smart Merge (Upsert)
                      </Text>
                      <Text style={styles.restoreModeDesc}>
                        Updates existing records and adds new ones. Safe for production.
                      </Text>
                    </View>
                  </Pressable>

                  <Pressable
                    style={[
                      styles.restoreModeCard,
                      restoreMode === "replace" && {
                        borderColor: colors.accent.danger,
                        backgroundColor: `${colors.accent.danger}15`,
                      },
                    ]}
                    onPress={() => setRestoreMode("replace")}
                  >
                    <MaterialIcons
                      name="published-with-changes"
                      size={20}
                      color={restoreMode === "replace" ? colors.accent.danger : colors.text.muted}
                    />
                    <View style={{ flex: 1, marginLeft: 8 }}>
                      <Text
                        style={[
                          styles.restoreModeTitle,
                          restoreMode === "replace" && { color: colors.accent.danger },
                        ]}
                      >
                        Clean Wipe & Replace
                      </Text>
                      <Text style={styles.restoreModeDesc}>
                        Wipes selected tables before restoring. Recommended only for clean syncs.
                      </Text>
                    </View>
                  </Pressable>
                </View>

                {/* Table Checklist */}
                {pendingValidation && (
                  <View style={styles.restorePreviewWrap}>
                    <Text style={styles.restorePreviewHeading}>
                      Collections to Restore ({restoreSelectedKeys.length} of {pendingValidation.collectionsFound.length}):
                    </Text>
                    <ScrollView style={styles.restorePreviewScroll} nestedScrollEnabled showsVerticalScrollIndicator>
                      {BACKUP_COLLECTIONS.filter((c) => pendingValidation.collectionsFound.includes(c.key)).map((c) => {
                        const records =
                          pendingValidation.parsedData[c.key] || pendingValidation.parsedData[c.collectionName] || [];
                        const isChecked = restoreSelectedKeys.includes(c.key);
                        return (
                          <Pressable
                            key={c.key}
                            style={styles.restorePreviewRow}
                            onPress={() => {
                              if (isChecked) {
                                setRestoreSelectedKeys((prev) => prev.filter((k) => k !== c.key));
                              } else {
                                setRestoreSelectedKeys((prev) => [...prev, c.key]);
                              }
                            }}
                          >
                            <MaterialIcons
                              name={isChecked ? "check-box" : "check-box-outline-blank"}
                              size={18}
                              color={isChecked ? colors.accent.primary : colors.text.muted}
                            />
                            <Text style={[styles.restorePreviewLabel, isChecked && { fontWeight: "700" }]}>
                              {c.label}
                            </Text>
                            <Text style={styles.restorePreviewCount}>{records.length} docs</Text>
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                  </View>
                )}

                <View style={styles.restoreModalActions}>
                  <Pressable
                    style={styles.restoreCancelBtn}
                    onPress={() => {
                      setShowRestoreConfirm(false);
                      setPendingValidation(null);
                    }}
                  >
                    <Text style={styles.restoreCancelBtnText}>Cancel</Text>
                  </Pressable>
                  <Pressable
                    disabled={restoreSelectedKeys.length === 0}
                    style={[
                      styles.restoreExecuteBtn,
                      {
                        backgroundColor:
                          restoreMode === "replace" ? colors.accent.danger : colors.accent.success,
                      },
                      restoreSelectedKeys.length === 0 && { opacity: 0.5 },
                    ]}
                    onPress={executeRestore}
                  >
                    <MaterialIcons name="restore" size={18} color="#fff" />
                    <Text style={styles.restoreExecuteBtnText}>
                      Restore ({restoreSelectedKeys.length})
                    </Text>
                  </Pressable>
                </View>
              </View>
            </View>
          </KeyboardAvoidingView>
        </Modal>

        {/* ── PIN Protection Modal ── */}
        <Modal
          visible={showPinModal}
          transparent
          animationType="fade"
          onRequestClose={() => {
            setShowPinModal(false);
            setPinInput("");
            setPinConfirm("");
            setPendingActionAfterPin(null);
          }}
        >
          <KeyboardAvoidingView behavior={kavBehavior} style={{ flex: 1 }}>
            <View style={[styles.modalBg, { paddingTop: Math.max(insets.top, 16) }]}>
              <View style={styles.pinModal}>
                <ScrollView style={{ width: "100%" }} contentContainerStyle={{ alignItems: "center" }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                <View style={styles.pinIconWrap}>
                  <MaterialIcons
                    name={pinAction === "setup" ? "lock" : pinAction === "disable" ? "lock-open" : "vpn-key"}
                    size={32}
                    color={colors.accent.primary}
                  />
                </View>
                <Text style={styles.pinTitle}>
                  {pinAction === "setup"
                    ? pinStep === "confirm"
                      ? "Confirm Backup PIN"
                      : "Set Backup Encryption PIN"
                    : pinAction === "disable"
                    ? "Enter PIN to Disable"
                    : "Enter Security PIN"}
                </Text>
                <Text style={styles.pinDesc}>
                  {pinAction === "setup" && pinStep === "enter"
                    ? "Choose a 4+ digit numeric PIN to protect and encrypt your backups."
                    : pinAction === "setup" && pinStep === "confirm"
                    ? "Re-enter the same PIN code to confirm."
                    : "Enter your PIN code to authorize this operation."}
                </Text>
                <TextInput
                  style={styles.pinInput}
                  value={pinInput}
                  onChangeText={setPinInput}
                  placeholder="••••"
                  placeholderTextColor={colors.text.muted}
                  keyboardType="number-pad"
                  secureTextEntry
                  maxLength={8}
                  autoFocus
                />
                <View style={styles.pinActions}>
                  <Pressable
                    style={styles.pinCancelBtn}
                    onPress={() => {
                      setShowPinModal(false);
                      setPinInput("");
                      setPinConfirm("");
                      setPendingActionAfterPin(null);
                    }}
                  >
                    <Text style={styles.pinCancelText}>Cancel</Text>
                  </Pressable>
                  <Pressable
                    style={[styles.pinSubmitBtn, !pinInput && { opacity: 0.5 }]}
                    onPress={handlePinSubmit}
                    disabled={!pinInput}
                  >
                    <Text style={styles.pinSubmitText}>
                      {pinAction === "setup" && pinStep === "enter" ? "Next" : "Confirm"}
                    </Text>
                  </Pressable>
                </View>
                </ScrollView>
              </View>
            </View>
          </KeyboardAvoidingView>
        </Modal>

        {/* ── Main Scrollable Content ── */}
        <ScrollView
          contentContainerStyle={[
            styles.container,
            { paddingTop: Math.max(insets.top + 8, spacing.md), paddingBottom: scrollBottomPadding },
          ]}
          showsVerticalScrollIndicator={false}
        >
          {/* Header */}
          <View style={styles.header}>
            <BackButton label="Settings" onPress={() => router.push("/settings")} style={{ marginBottom: 12 }} />
            <View style={styles.headerTitleRow}>
              <MaterialIcons name="cloud-sync" size={28} color={colors.accent.success} />
              <Text style={styles.title}>Backup & Restore</Text>
            </View>
            <Text style={styles.subtitle}>
              Full offline snapshots, cryptographic checksum integrity, and Firebase Cloud Storage sync.
            </Text>
          </View>

          {/* ── Navigation Tabs ── */}
          <View style={styles.tabBar}>
            <Pressable
              style={[styles.tabBtn, activeTab === "local" && styles.tabBtnActive]}
              onPress={() => setActiveTab("local")}
            >
              <MaterialIcons
                name="folder"
                size={18}
                color={activeTab === "local" ? colors.accent.primary : colors.text.muted}
              />
              <Text style={[styles.tabBtnText, activeTab === "local" && styles.tabBtnTextActive]}>
                Local Backups
              </Text>
            </Pressable>

            <Pressable
              style={[styles.tabBtn, activeTab === "cloud" && styles.tabBtnActive]}
              onPress={() => setActiveTab("cloud")}
            >
              <MaterialIcons
                name="cloud"
                size={18}
                color={activeTab === "cloud" ? colors.accent.primary : colors.text.muted}
              />
              <Text style={[styles.tabBtnText, activeTab === "cloud" && styles.tabBtnTextActive]}>
                Cloud Storage
              </Text>
            </Pressable>

            <Pressable
              style={[styles.tabBtn, activeTab === "automation" && styles.tabBtnActive]}
              onPress={() => setActiveTab("automation")}
            >
              <MaterialIcons
                name="tune"
                size={18}
                color={activeTab === "automation" ? colors.accent.primary : colors.text.muted}
              />
              <Text style={[styles.tabBtnText, activeTab === "automation" && styles.tabBtnTextActive]}>
                Settings
              </Text>
            </Pressable>
          </View>

          {/* ════════════ TAB 1: LOCAL BACKUPS & CREATE ════════════ */}
          {activeTab === "local" && (
            <View>
              {/* Quick Actions Card */}
              <View style={styles.quickActionsCard}>
                <Pressable
                  style={({ pressed }) => [styles.actionBtn, styles.createBtn, pressed && styles.btnPressed]}
                  onPress={handleInitiateCreateBackup}
                >
                  <View style={styles.actionBtnIcon}>
                    <MaterialIcons name="backup" size={26} color="#fff" />
                  </View>
                  <Text style={styles.actionBtnLabel}>Create Backup</Text>
                  <Text style={styles.actionBtnHint}>
                    {exportFormat === "csv" ? "CSV Spreadsheet Report" : "Full JSON Snapshot"}
                  </Text>
                </Pressable>

                <Pressable
                  style={({ pressed }) => [styles.actionBtn, styles.restoreBtn, pressed && styles.btnPressed]}
                  onPress={handleInitiateRestorePicker}
                >
                  <View style={[styles.actionBtnIcon, { backgroundColor: "rgba(59,130,246,0.2)" }]}>
                    <MaterialIcons name="restore" size={26} color="#fff" />
                  </View>
                  <Text style={styles.actionBtnLabel}>Restore File</Text>
                  <Text style={styles.actionBtnHint}>Browse Device Storage</Text>
                </Pressable>
              </View>

              {/* Export Format Selector */}
              <View style={styles.sectionCard}>
                <View style={styles.sectionHeader}>
                  <MaterialIcons name="swap-horiz" size={20} color={colors.accent.primary} />
                  <Text style={styles.sectionTitle}>Snapshot Format</Text>
                </View>
                <View style={styles.formatRow}>
                  <Pressable
                    style={[styles.formatOption, exportFormat === "json" && styles.formatOptionActive]}
                    onPress={() => setExportFormat("json")}
                  >
                    <MaterialIcons
                      name="code"
                      size={20}
                      color={exportFormat === "json" ? colors.accent.primary : colors.text.muted}
                    />
                    <Text style={[styles.formatText, exportFormat === "json" && styles.formatTextActive]}>
                      JSON
                    </Text>
                    <Text style={styles.formatHint}>Full Database</Text>
                  </Pressable>
                  <Pressable
                    style={[styles.formatOption, exportFormat === "csv" && styles.formatOptionActive]}
                    onPress={() => setExportFormat("csv")}
                  >
                    <MaterialIcons
                      name="grid-on"
                      size={20}
                      color={exportFormat === "csv" ? colors.accent.primary : colors.text.muted}
                    />
                    <Text style={[styles.formatText, exportFormat === "csv" && styles.formatTextActive]}>
                      CSV
                    </Text>
                    <Text style={styles.formatHint}>Excel / Sheet</Text>
                  </Pressable>
                </View>
              </View>

              {/* Backup Scope & Collection Selector */}
              <View style={styles.sectionCard}>
                <View style={styles.sectionHeader}>
                  <MaterialIcons name="checklist" size={20} color={colors.accent.primary} />
                  <Text style={styles.sectionTitle}>Included Tables</Text>
                  <Text style={styles.sectionBadge}>
                    {selectedCollections.size}/{BACKUP_COLLECTIONS.length}
                  </Text>
                </View>

                {/* Scope Search Box */}
                <View style={styles.scopeSearchBox}>
                  <MaterialIcons name="search" size={18} color={colors.text.muted} />
                  <TextInput
                    value={scopeSearch}
                    onChangeText={setScopeSearch}
                    placeholder="Search collections..."
                    placeholderTextColor={colors.text.muted}
                    style={styles.scopeSearchInput}
                  />
                  {scopeSearch ? (
                    <Pressable onPress={() => setScopeSearch("")}>
                      <MaterialIcons name="cancel" size={16} color={colors.text.muted} />
                    </Pressable>
                  ) : null}
                </View>

                <Pressable style={styles.selectAllRow} onPress={toggleAllCollections}>
                  <MaterialIcons
                    name={allSelected ? "check-box" : "check-box-outline-blank"}
                    size={22}
                    color={allSelected ? colors.accent.primary : colors.text.muted}
                  />
                  <Text style={[styles.selectAllText, allSelected && { color: colors.accent.primary }]}>
                    {allSelected ? "Deselect All Tables" : "Select All 38 Tables"}
                  </Text>
                </Pressable>

                {filteredScopeCategories.map((cat) => {
                  const catAllSelected = cat.keys.every((k) => selectedCollections.has(k));
                  const catSomeSelected = cat.keys.some((k) => selectedCollections.has(k));
                  return (
                    <View key={cat.name} style={styles.categoryBlock}>
                      <Pressable style={styles.categoryHeader} onPress={() => toggleCategory(cat.keys)}>
                        <MaterialIcons
                          name={
                            catAllSelected
                              ? "check-box"
                              : catSomeSelected
                              ? "indeterminate-check-box"
                              : "check-box-outline-blank"
                          }
                          size={20}
                          color={
                            catAllSelected
                              ? colors.accent.primary
                              : catSomeSelected
                              ? colors.accent.warning
                              : colors.text.muted
                          }
                        />
                        <MaterialIcons name={cat.icon as any} size={16} color={colors.text.secondary} />
                        <Text style={styles.categoryName}>{cat.name}</Text>
                        <Text style={styles.categoryCounts}>
                          {cat.keys.filter((k) => selectedCollections.has(k)).length}/{cat.keys.length}
                        </Text>
                      </Pressable>
                      <View style={styles.categoryItems}>
                        {cat.keys.map((key) => {
                          const col = BACKUP_COLLECTIONS.find((c) => c.key === key);
                          if (!col) return null;
                          const isSelected = selectedCollections.has(key);
                          return (
                            <Pressable
                              key={key}
                              style={styles.collectionToggleRow}
                              onPress={() => toggleCollection(key)}
                            >
                              <MaterialIcons
                                name={isSelected ? "check-box" : "check-box-outline-blank"}
                                size={18}
                                color={isSelected ? colors.accent.success : colors.text.muted}
                              />
                              <Text
                                style={[styles.collectionToggleLabel, isSelected && { color: colors.text.primary }]}
                              >
                                {col.label}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>
                  );
                })}
              </View>

              {/* Saved Backup Files History */}
              <View style={styles.sectionCard}>
                <View style={styles.sectionHeader}>
                  <MaterialIcons name="history" size={20} color={colors.accent.info} />
                  <Text style={styles.sectionTitle}>Saved Local Backups</Text>
                  <Text style={styles.sectionBadge}>{localBackups.length}</Text>
                  <Pressable onPress={refreshLocalBackups} style={{ padding: 4 }}>
                    <MaterialIcons name="refresh" size={18} color={colors.text.secondary} />
                  </Pressable>
                </View>

                {isLoadingLocal ? (
                  <View style={styles.emptyState}>
                    <ActivityIndicator size="small" color={colors.accent.primary} />
                    <Text style={styles.emptyHint}>Scanning backup directory...</Text>
                  </View>
                ) : localBackups.length === 0 ? (
                  <View style={styles.emptyState}>
                    <MaterialIcons name="cloud-off" size={40} color={colors.text.muted} />
                    <Text style={styles.emptyText}>No backups created yet</Text>
                    <Text style={styles.emptyHint}>Tap "Create Backup" above to generate your first snapshot.</Text>
                  </View>
                ) : (
                  localBackups.map((file, idx) => (
                    <View
                      key={file.name}
                      style={[styles.historyItem, idx === localBackups.length - 1 && { borderBottomWidth: 0 }]}
                    >
                      <Pressable
                        style={{ flex: 1, flexDirection: "row", alignItems: "center" }}
                        onPress={() => setInspectFile(file)}
                      >
                        <View style={styles.historyIconWrap}>
                          <MaterialIcons
                            name={file.name.endsWith(".csv") ? "grid-on" : "code"}
                            size={20}
                            color={file.name.endsWith(".csv") ? colors.accent.warning : colors.accent.success}
                          />
                        </View>
                        <View style={styles.historyInfo}>
                          <Text style={styles.historyName} numberOfLines={1}>
                            {file.name}
                          </Text>
                          <View style={styles.historyMetaRow}>
                            <Text style={styles.historyMeta}>{formatDate(file.modificationTime)}</Text>
                            <Text style={styles.historyMetaDot}>•</Text>
                            <Text style={styles.historyMeta}>{formatTime(file.modificationTime)}</Text>
                            <Text style={styles.historyMetaDot}>•</Text>
                            <Text style={styles.historyMeta}>{formatFileSize(file.size)}</Text>
                          </View>
                        </View>
                      </Pressable>
                      <View style={styles.historyActions}>
                        <Pressable
                          style={styles.historyActionBtn}
                          onPress={() => setInspectFile(file)}
                          accessibilityLabel="Inspect"
                        >
                          <MaterialIcons name="visibility" size={17} color={colors.accent.primary} />
                        </Pressable>
                        {!file.name.endsWith(".csv") && (
                          <Pressable
                            style={styles.historyActionBtn}
                            onPress={() => handleRestoreFromFile(file)}
                            accessibilityLabel="Restore"
                          >
                            <MaterialIcons name="restore" size={17} color={colors.accent.success} />
                          </Pressable>
                        )}
                        <Pressable
                          style={styles.historyActionBtn}
                          onPress={() => handleUploadLocalToCloud(file)}
                          accessibilityLabel="Cloud Upload"
                        >
                          <MaterialIcons name="cloud-upload" size={17} color={colors.accent.info} />
                        </Pressable>
                        <Pressable
                          style={styles.historyActionBtn}
                          onPress={() => handleShareFile(file)}
                          accessibilityLabel="Share"
                        >
                          <MaterialIcons name="share" size={17} color={colors.text.secondary} />
                        </Pressable>
                        <Pressable
                          style={styles.historyActionBtn}
                          onPress={() => handleDeleteLocalFile(file)}
                          accessibilityLabel="Delete"
                        >
                          <MaterialIcons name="delete-outline" size={17} color={colors.accent.danger} />
                        </Pressable>
                      </View>
                    </View>
                  ))
                )}
              </View>

              {/* Summary Metrics */}
              <View style={styles.sectionCard}>
                <View style={styles.sectionHeader}>
                  <MaterialIcons name="info-outline" size={20} color={colors.accent.info} />
                  <Text style={styles.sectionTitle}>Backup Metrics Summary</Text>
                </View>
                <View style={styles.summaryGrid}>
                  <View style={styles.summaryItem}>
                    <Text style={styles.summaryValue}>{selectedCollections.size}</Text>
                    <Text style={styles.summaryLabel}>Selected Scope</Text>
                  </View>
                  <View style={styles.summaryItem}>
                    <Text style={styles.summaryValue}>{BACKUP_COLLECTIONS.length}</Text>
                    <Text style={styles.summaryLabel}>Total Tables</Text>
                  </View>
                  <View style={styles.summaryItem}>
                    <Text style={styles.summaryValue}>{localBackups.length}</Text>
                    <Text style={styles.summaryLabel}>Saved Files</Text>
                  </View>
                  <View style={styles.summaryItem}>
                    <Text style={styles.summaryValue}>
                      {localBackups.length > 0 ? formatFileSize(localBackups[0].size) : "—"}
                    </Text>
                    <Text style={styles.summaryLabel}>Latest Snapshot</Text>
                  </View>
                </View>
              </View>
            </View>
          )}

          {/* ════════════ TAB 2: CLOUD STORAGE (FIREBASE) ════════════ */}
          {activeTab === "cloud" && (
            <View>
              {/* Cloud Account Info Card */}
              <View style={styles.sectionCard}>
                <View style={styles.sectionHeader}>
                  <MaterialIcons name="cloud-done" size={20} color={colors.accent.primary} />
                  <Text style={styles.sectionTitle}>Firebase Cloud Storage Status</Text>
                </View>
                <View style={styles.cloudInfoRow}>
                  <Text style={styles.cloudInfoLabel}>Project ID:</Text>
                  <Text style={styles.cloudInfoValue}>{currentConfig.projectId || "hollow-block-app"}</Text>
                </View>
                <View style={styles.cloudInfoRow}>
                  <Text style={styles.cloudInfoLabel}>User Account:</Text>
                  <Text style={styles.cloudInfoValue}>
                    {auth.currentUser?.email || auth.currentUser?.uid || "Offline / Anonymous"}
                  </Text>
                </View>
                <View style={styles.cloudInfoRow}>
                  <Text style={styles.cloudInfoLabel}>Cloud Snapshots:</Text>
                  <Text style={styles.cloudInfoValue}>{cloudBackups.length} stored files</Text>
                </View>

                {localBackups.length > 0 && (
                  <Pressable
                    style={[styles.cloudSyncBtn, { backgroundColor: colors.accent.primary }]}
                    onPress={() => handleUploadLocalToCloud(localBackups[0])}
                  >
                    <MaterialIcons name="cloud-upload" size={18} color="#fff" />
                    <Text style={styles.cloudSyncBtnText}>Sync Latest Local Backup to Cloud</Text>
                  </Pressable>
                )}
              </View>

              {/* Cloud Backups List */}
              <View style={styles.sectionCard}>
                <View style={styles.sectionHeader}>
                  <MaterialIcons name="cloud-queue" size={20} color={colors.accent.primary} />
                  <Text style={styles.sectionTitle}>Cloud Backups on Firebase</Text>
                  <Text style={styles.sectionBadge}>{cloudBackups.length}</Text>
                  <Pressable onPress={refreshCloudBackups} style={{ padding: 4 }}>
                    <MaterialIcons name="refresh" size={18} color={colors.text.secondary} />
                  </Pressable>
                </View>

                {isLoadingCloud ? (
                  <View style={styles.emptyState}>
                    <ActivityIndicator size="small" color={colors.accent.primary} />
                    <Text style={styles.emptyHint}>Querying Firebase Cloud Storage...</Text>
                  </View>
                ) : cloudBackups.length === 0 ? (
                  <View style={styles.emptyState}>
                    <MaterialIcons name="cloud-off" size={40} color={colors.text.muted} />
                    <Text style={styles.emptyText}>No Cloud Backups Found</Text>
                    <Text style={styles.emptyHint}>
                      Upload a local backup to Firebase Storage to safeguard your data off-device.
                    </Text>
                  </View>
                ) : (
                  cloudBackups.map((item, idx) => (
                    <View
                      key={item.fullPath}
                      style={[styles.historyItem, idx === cloudBackups.length - 1 && { borderBottomWidth: 0 }]}
                    >
                      <View style={styles.historyIconWrap}>
                        <MaterialIcons name="cloud" size={20} color={colors.accent.primary} />
                      </View>
                      <View style={styles.historyInfo}>
                        <Text style={styles.historyName} numberOfLines={1}>
                          {item.name}
                        </Text>
                        <View style={styles.historyMetaRow}>
                          <Text style={styles.historyMeta}>{formatDate(item.timeCreated)}</Text>
                          <Text style={styles.historyMetaDot}>•</Text>
                          <Text style={styles.historyMeta}>{formatTime(item.timeCreated)}</Text>
                          <Text style={styles.historyMetaDot}>•</Text>
                          <Text style={styles.historyMeta}>{formatFileSize(item.size)}</Text>
                        </View>
                      </View>
                      <View style={styles.historyActions}>
                        {cloudActionInProgress === item.name ? (
                          <ActivityIndicator size="small" color={colors.accent.primary} />
                        ) : (
                          <>
                            <Pressable
                              style={styles.historyActionBtn}
                              onPress={() => handleRestoreDirectFromCloud(item)}
                              accessibilityLabel="Restore Direct"
                            >
                              <MaterialIcons name="restore" size={17} color={colors.accent.success} />
                            </Pressable>
                            <Pressable
                              style={styles.historyActionBtn}
                              onPress={() => handleDownloadCloudBackup(item)}
                              accessibilityLabel="Download to Local"
                            >
                              <MaterialIcons name="download" size={17} color={colors.accent.primary} />
                            </Pressable>
                            <Pressable
                              style={styles.historyActionBtn}
                              onPress={() => handleDeleteCloudFile(item)}
                              accessibilityLabel="Delete Cloud File"
                            >
                              <MaterialIcons name="delete-outline" size={17} color={colors.accent.danger} />
                            </Pressable>
                          </>
                        )}
                      </View>
                    </View>
                  ))
                )}
              </View>
            </View>
          )}

          {/* ════════════ TAB 3: AUTOMATION & SECURITY ════════════ */}
          {activeTab === "automation" && (
            <View>
              {/* Scheduled Background Backup */}
              <View style={styles.sectionCard}>
                <View style={styles.sectionHeader}>
                  <MaterialIcons name="schedule" size={20} color={colors.accent.warning} />
                  <Text style={styles.sectionTitle}>Automated Scheduled Backup</Text>
                </View>
                <View style={styles.switchRow}>
                  <View style={{ flex: 1, marginRight: 8 }}>
                    <Text style={styles.switchLabel}>Enable Background Auto-Backup</Text>
                    <Text style={styles.switchHint}>Silently creates complete database snapshots on app launch</Text>
                  </View>
                  <Switch
                    value={autoBackupEnabled}
                    onValueChange={(val) => {
                      setAutoBackupEnabled(val);
                      saveAutoBackupSettings(val, autoFrequency);
                    }}
                    trackColor={{ false: colors.border.subtle, true: `${colors.accent.success}60` }}
                    thumbColor={autoBackupEnabled ? colors.accent.success : colors.text.muted}
                  />
                </View>
                {autoBackupEnabled && (
                  <View style={styles.freqRow}>
                    {(["daily", "weekly", "monthly"] as FrequencyOption[]).map((freq) => (
                      <Pressable
                        key={freq}
                        style={[styles.freqChip, autoFrequency === freq && styles.freqChipActive]}
                        onPress={() => {
                          setAutoFrequency(freq);
                          saveAutoBackupSettings(autoBackupEnabled, freq);
                        }}
                      >
                        <Text style={[styles.freqChipText, autoFrequency === freq && styles.freqChipTextActive]}>
                          {freq.charAt(0).toUpperCase() + freq.slice(1)}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                )}
              </View>

              {/* Retention Policy Card */}
              <View style={styles.sectionCard}>
                <View style={styles.sectionHeader}>
                  <MaterialIcons name="auto-delete" size={20} color={colors.accent.info} />
                  <Text style={styles.sectionTitle}>Snapshot Retention Policy</Text>
                </View>
                <Text style={styles.retentionDesc}>
                  Limit the number of local backup files stored on this device to conserve storage space. Older
                  snapshots will be automatically pruned.
                </Text>
                <View style={styles.freqRow}>
                  {[5, 10, 20].map((num) => (
                    <Pressable
                      key={num}
                      style={[styles.freqChip, retentionLimit === num && styles.freqChipActive]}
                      onPress={() => saveRetentionLimit(num)}
                    >
                      <Text style={[styles.freqChipText, retentionLimit === num && styles.freqChipTextActive]}>
                        Keep {num}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>

              {/* Security & PIN Protection */}
              <View style={styles.sectionCard}>
                <View style={styles.sectionHeader}>
                  <MaterialIcons name="security" size={20} color={colors.accent.success} />
                  <Text style={styles.sectionTitle}>Security & PIN Protection</Text>
                </View>
                <View style={styles.switchRow}>
                  <View style={{ flex: 1, marginRight: 8 }}>
                    <Text style={styles.switchLabel}>PIN Encryption</Text>
                    <Text style={styles.switchHint}>Encrypts backup files with a secret numeric code</Text>
                  </View>
                  <Switch
                    value={pinEnabled}
                    onValueChange={handlePinToggle}
                    trackColor={{ false: colors.border.subtle, true: `${colors.accent.success}60` }}
                    thumbColor={pinEnabled ? colors.accent.success : colors.text.muted}
                  />
                </View>
                {pinEnabled && (
                  <View style={styles.pinStatusBadge}>
                    <MaterialIcons name="lock" size={14} color={colors.accent.success} />
                    <Text style={styles.pinStatusText}>PIN protection is active on exports and restores</Text>
                  </View>
                )}
              </View>

              {/* Maintenance & Cleanup */}
              <View style={[styles.sectionCard, styles.dangerCard]}>
                <View style={styles.sectionHeader}>
                  <MaterialIcons name="cleaning-services" size={20} color={colors.accent.danger} />
                  <Text style={[styles.sectionTitle, { color: colors.accent.danger }]}>Maintenance Utilities</Text>
                </View>
                <Pressable
                  style={({ pressed }) => [styles.dangerBtn, pressed && { opacity: 0.8 }]}
                  onPress={handlePruneMaintenance}
                >
                  <MaterialIcons name="delete-sweep" size={20} color={colors.accent.danger} />
                  <Text style={styles.dangerBtnText}>Prune Old Backups (Keep {retentionLimit})</Text>
                </Pressable>
                <Text style={styles.dangerHint}>
                  Frees up disk space by removing backups beyond the latest {retentionLimit} files.
                </Text>
              </View>
            </View>
          )}

          <View style={{ height: 40 }} />
        </ScrollView>
      </AnimatedPage>
    </ProtectedRoute>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const getStyles = (theme: any) => {
  const { colors, spacing, radius, shadows } = theme;

  return StyleSheet.create({
    container: {
      paddingBottom: 30,
      backgroundColor: colors.bg.card,
    },

    // Header
    header: {
      paddingHorizontal: spacing.lg,
      paddingTop: 16,
      paddingBottom: spacing.md,
      backgroundColor: colors.bg.card,
    },
    headerTitleRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      marginBottom: 6,
    },
    title: {
      fontSize: 24,
      fontWeight: "800",
      color: colors.text.primary,
    },
    subtitle: {
      fontSize: 13,
      fontWeight: "500",
      color: colors.text.muted,
      lineHeight: 18,
    },

    // Tab Bar
    tabBar: {
      flexDirection: "row",
      paddingHorizontal: spacing.lg,
      marginBottom: spacing.md,
      gap: 8,
    },
    tabBtn: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingVertical: 10,
      borderRadius: radius.md,
      backgroundColor: colors.bg.primary,
      borderWidth: 1.5,
      borderColor: colors.border.subtle,
    },
    tabBtnActive: {
      backgroundColor: `${colors.accent.primary}12`,
      borderColor: colors.accent.primary,
    },
    tabBtnText: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.text.muted,
    },
    tabBtnTextActive: {
      color: colors.accent.primary,
      fontWeight: "700",
    },

    // Quick Actions
    quickActionsCard: {
      flexDirection: "row",
      gap: 12,
      paddingHorizontal: spacing.lg,
      paddingBottom: spacing.md,
    },
    actionBtn: {
      flex: 1,
      borderRadius: radius.lg,
      paddingVertical: 18,
      paddingHorizontal: spacing.md,
      alignItems: "center",
      gap: 8,
      ...shadows.card,
    },
    createBtn: {
      backgroundColor: colors.accent.success,
    },
    restoreBtn: {
      backgroundColor: colors.accent.primary,
    },
    btnPressed: {
      opacity: 0.85,
      transform: [{ scale: 0.98 }],
    },
    actionBtnIcon: {
      width: 46,
      height: 46,
      borderRadius: 23,
      backgroundColor: "rgba(255,255,255,0.2)",
      alignItems: "center",
      justifyContent: "center",
    },
    actionBtnLabel: {
      fontSize: 15,
      fontWeight: "700",
      color: "#fff",
    },
    actionBtnHint: {
      fontSize: 11,
      fontWeight: "500",
      color: "rgba(255,255,255,0.8)",
    },

    // Section Cards
    sectionCard: {
      marginHorizontal: spacing.lg,
      marginBottom: spacing.md,
      backgroundColor: colors.bg.card,
      borderRadius: radius.lg,
      padding: spacing.lg,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      ...shadows.subtle,
    },
    sectionHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginBottom: spacing.md,
    },
    sectionTitle: {
      fontSize: 15,
      fontWeight: "700",
      color: colors.text.primary,
      flex: 1,
    },
    sectionBadge: {
      backgroundColor: `${colors.accent.primary}18`,
      color: colors.accent.primary,
      fontSize: 12,
      fontWeight: "700",
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 10,
      overflow: "hidden",
    },

    // Format picker
    formatRow: {
      flexDirection: "row",
      gap: 10,
    },
    formatOption: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingVertical: 12,
      paddingHorizontal: 14,
      borderRadius: radius.md,
      borderWidth: 1.5,
      borderColor: colors.border.subtle,
      backgroundColor: colors.bg.primary,
    },
    formatOptionActive: {
      borderColor: colors.accent.primary,
      backgroundColor: `${colors.accent.primary}0C`,
    },
    formatText: {
      fontSize: 14,
      fontWeight: "600",
      color: colors.text.secondary,
    },
    formatTextActive: {
      color: colors.accent.primary,
      fontWeight: "700",
    },
    formatHint: {
      fontSize: 10,
      fontWeight: "500",
      color: colors.text.muted,
      marginLeft: "auto",
    },

    // Scope search
    scopeSearchBox: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 10,
      paddingHorizontal: 10,
      height: 38,
      marginBottom: 10,
      gap: 6,
    },
    scopeSearchInput: {
      flex: 1,
      fontSize: 12,
      color: colors.text.primary,
    },
    selectAllRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 8,
      paddingHorizontal: 4,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
      marginBottom: spacing.sm,
    },
    selectAllText: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.text.primary,
    },
    categoryBlock: {
      marginBottom: spacing.sm,
    },
    categoryHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingVertical: 8,
      paddingHorizontal: 4,
      backgroundColor: colors.bg.primary,
      borderRadius: radius.sm,
      marginBottom: 4,
    },
    categoryName: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.text.primary,
      flex: 1,
    },
    categoryCounts: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.text.muted,
      paddingHorizontal: 6,
    },
    categoryItems: {
      paddingLeft: 20,
    },
    collectionToggleRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingVertical: 5,
      paddingHorizontal: 4,
    },
    collectionToggleLabel: {
      fontSize: 12,
      fontWeight: "500",
      color: colors.text.muted,
    },

    // Switch & Freq
    switchRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
    },
    switchLabel: {
      fontSize: 14,
      fontWeight: "600",
      color: colors.text.primary,
    },
    switchHint: {
      fontSize: 12,
      color: colors.text.muted,
      marginTop: 2,
    },
    freqRow: {
      flexDirection: "row",
      gap: 8,
      marginTop: spacing.md,
    },
    freqChip: {
      flex: 1,
      paddingVertical: 10,
      borderRadius: radius.md,
      alignItems: "center",
      borderWidth: 1.5,
      borderColor: colors.border.subtle,
      backgroundColor: colors.bg.primary,
    },
    freqChipActive: {
      borderColor: colors.accent.warning,
      backgroundColor: `${colors.accent.warning}15`,
    },
    freqChipText: {
      fontSize: 13,
      fontWeight: "600",
      color: colors.text.secondary,
    },
    freqChipTextActive: {
      color: colors.accent.warning,
      fontWeight: "700",
    },
    retentionDesc: {
      fontSize: 12,
      color: colors.text.muted,
      lineHeight: 17,
      marginBottom: 4,
    },

    // History items
    historyItem: {
      flexDirection: "row",
      alignItems: "center",
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
      gap: 8,
    },
    historyIconWrap: {
      width: 36,
      height: 36,
      borderRadius: 8,
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      alignItems: "center",
      justifyContent: "center",
      marginRight: 6,
    },
    historyInfo: {
      flex: 1,
    },
    historyName: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.text.primary,
      marginBottom: 2,
    },
    historyMetaRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
    historyMeta: {
      fontSize: 10,
      fontWeight: "500",
      color: colors.text.muted,
    },
    historyMetaDot: {
      fontSize: 10,
      color: colors.text.muted,
    },
    historyActions: {
      flexDirection: "row",
      gap: 4,
    },
    historyActionBtn: {
      width: 32,
      height: 32,
      borderRadius: 8,
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      alignItems: "center",
      justifyContent: "center",
    },

    // Empty state
    emptyState: {
      alignItems: "center",
      paddingVertical: 24,
      gap: 6,
    },
    emptyText: {
      fontSize: 14,
      fontWeight: "600",
      color: colors.text.secondary,
    },
    emptyHint: {
      fontSize: 12,
      color: colors.text.muted,
      textAlign: "center",
      paddingHorizontal: 20,
    },

    // Summary
    summaryGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    summaryItem: {
      flex: 1,
      minWidth: "42%" as any,
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: radius.md,
      paddingVertical: 12,
      paddingHorizontal: 10,
      alignItems: "center",
    },
    summaryValue: {
      fontSize: 18,
      fontWeight: "800",
      color: colors.text.primary,
      marginBottom: 2,
    },
    summaryLabel: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.text.muted,
      textTransform: "uppercase",
      letterSpacing: 0.5,
    },

    // Cloud Info
    cloudInfoRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      paddingVertical: 6,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
    },
    cloudInfoLabel: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.text.muted,
    },
    cloudInfoValue: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.text.primary,
    },
    cloudSyncBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingVertical: 12,
      borderRadius: radius.md,
      marginTop: spacing.md,
    },
    cloudSyncBtnText: {
      fontSize: 13,
      fontWeight: "700",
      color: "#fff",
    },

    // Security / PIN
    pinStatusBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      marginTop: spacing.md,
      paddingVertical: 6,
      paddingHorizontal: 10,
      borderRadius: radius.sm,
      backgroundColor: `${colors.accent.success}18`,
    },
    pinStatusText: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.accent.success,
    },

    // Danger zone
    dangerCard: {
      borderColor: `${colors.accent.danger}40`,
    },
    dangerBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingVertical: 11,
      borderRadius: radius.md,
      borderWidth: 1.5,
      borderColor: colors.accent.danger,
      backgroundColor: `${colors.accent.danger}15`,
    },
    dangerBtnText: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.accent.danger,
    },
    dangerHint: {
      fontSize: 11,
      color: colors.text.muted,
      textAlign: "center",
      marginTop: spacing.sm,
    },

    // Modals General
    modalBg: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.6)",
      justifyContent: "center",
      alignItems: "center",
      padding: spacing.lg,
    },
    modalHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      marginBottom: spacing.md,
      width: "100%",
    },
    modalTitle: {
      fontSize: 16,
      fontWeight: "700",
      color: colors.text.primary,
      flex: 1,
    },
    modalCloseBtn: {
      padding: 4,
    },

    // Inspect Modal
    inspectModal: {
      backgroundColor: colors.bg.card,
      borderRadius: radius.xl,
      padding: spacing.lg,
      width: "92%",
      maxWidth: 440,
      maxHeight: "88%",
      ...shadows.elevated,
    },
    inspectDetailsCard: {
      backgroundColor: colors.bg.primary,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      padding: spacing.md,
      gap: 8,
      marginBottom: spacing.md,
    },
    inspectDetailRow: {
      flexDirection: "row",
      justifyContent: "space-between",
    },
    inspectDetailLabel: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.text.muted,
    },
    inspectDetailValue: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.text.primary,
    },
    inspectActionsGrid: {
      gap: 8,
      width: "100%",
    },
    inspectBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingVertical: 10,
      borderRadius: radius.md,
    },
    inspectBtnText: {
      fontSize: 13,
      fontWeight: "700",
      color: "#fff",
    },

    // Progress Modal
    progressModal: {
      backgroundColor: colors.bg.card,
      borderRadius: radius.xl,
      padding: spacing.xxl,
      width: "92%",
      maxWidth: 400,
      alignItems: "center",
      ...shadows.elevated,
    },
    progressIconWrap: {
      marginBottom: spacing.md,
    },
    progressTitle: {
      fontSize: 16,
      fontWeight: "700",
      color: colors.text.primary,
      marginBottom: 4,
      textAlign: "center",
    },
    progressSubMessage: {
      fontSize: 12,
      color: colors.text.muted,
      marginBottom: spacing.md,
      textAlign: "center",
    },
    stepsContainer: {
      alignSelf: "stretch",
      gap: 12,
      marginBottom: spacing.lg,
    },
    stepRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    stepDot: {
      width: 18,
      height: 18,
      borderRadius: 9,
      backgroundColor: colors.border.subtle,
      alignItems: "center",
      justifyContent: "center",
    },
    stepLabel: {
      fontSize: 13,
      fontWeight: "500",
      color: colors.text.muted,
    },
    progressErrorText: {
      fontSize: 12,
      color: colors.accent.danger,
      textAlign: "center",
      marginBottom: spacing.md,
    },
    progressCloseBtn: {
      backgroundColor: colors.accent.success,
      paddingVertical: 10,
      paddingHorizontal: 28,
      borderRadius: radius.md,
    },
    progressCloseBtnText: {
      fontSize: 13,
      fontWeight: "700",
      color: "#fff",
    },

    // Restore Confirm Modal
    restoreConfirmModal: {
      backgroundColor: colors.bg.card,
      borderRadius: radius.xl,
      padding: spacing.lg,
      width: "92%",
      maxWidth: 460,
      maxHeight: "88%",
      ...shadows.elevated,
    },
    restoreFileHeaderName: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.text.muted,
      marginBottom: 10,
    },
    integrityBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingVertical: 8,
      paddingHorizontal: 10,
      borderRadius: radius.sm,
      borderWidth: 1,
      marginBottom: 12,
    },
    integrityBadgeText: {
      fontSize: 11,
      fontWeight: "700",
      flex: 1,
    },
    restoreModeContainer: {
      width: "100%",
      gap: 6,
      marginBottom: 12,
    },
    restoreModeCard: {
      flexDirection: "row",
      alignItems: "center",
      padding: 10,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 10,
      backgroundColor: colors.bg.primary,
    },
    restoreModeTitle: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.text.primary,
    },
    restoreModeDesc: {
      fontSize: 10,
      color: colors.text.muted,
      lineHeight: 13,
      marginTop: 2,
    },
    restorePreviewWrap: {
      alignSelf: "stretch",
      marginBottom: spacing.md,
    },
    restorePreviewHeading: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.text.muted,
      textTransform: "uppercase",
      letterSpacing: 0.5,
      marginBottom: 6,
    },
    restorePreviewScroll: {
      maxHeight: 140,
      backgroundColor: colors.bg.primary,
      borderRadius: radius.sm,
      paddingHorizontal: spacing.sm,
      paddingVertical: 4,
    },
    restorePreviewRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingVertical: 6,
    },
    restorePreviewLabel: {
      fontSize: 12,
      fontWeight: "500",
      color: colors.text.primary,
      flex: 1,
    },
    restorePreviewCount: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.accent.success,
    },
    restoreModalActions: {
      flexDirection: "row",
      gap: 10,
      alignSelf: "stretch",
    },
    restoreCancelBtn: {
      flex: 1,
      paddingVertical: 10,
      borderRadius: radius.md,
      alignItems: "center",
      borderWidth: 1,
      borderColor: colors.border.subtle,
      backgroundColor: colors.bg.primary,
    },
    restoreCancelBtnText: {
      fontSize: 13,
      fontWeight: "600",
      color: colors.text.secondary,
    },
    restoreExecuteBtn: {
      flex: 1,
      flexDirection: "row",
      paddingVertical: 10,
      borderRadius: radius.md,
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
    },
    restoreExecuteBtnText: {
      fontSize: 13,
      fontWeight: "700",
      color: "#fff",
    },

    // PIN Modal
    pinModal: {
      backgroundColor: colors.bg.card,
      borderRadius: radius.xl,
      padding: spacing.xl,
      width: "92%",
      maxWidth: 380,
      alignItems: "center",
      ...shadows.elevated,
    },
    pinIconWrap: {
      width: 50,
      height: 50,
      borderRadius: 25,
      backgroundColor: `${colors.accent.primary}18`,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: spacing.md,
    },
    pinTitle: {
      fontSize: 16,
      fontWeight: "700",
      color: colors.text.primary,
      marginBottom: 4,
      textAlign: "center",
    },
    pinDesc: {
      fontSize: 12,
      color: colors.text.muted,
      textAlign: "center",
      marginBottom: spacing.md,
      lineHeight: 16,
    },
    pinInput: {
      width: "100%",
      backgroundColor: colors.bg.primary,
      borderRadius: radius.md,
      borderWidth: 1.5,
      borderColor: colors.border.subtle,
      paddingVertical: 10,
      paddingHorizontal: spacing.lg,
      fontSize: 22,
      fontWeight: "700",
      color: colors.text.primary,
      textAlign: "center",
      letterSpacing: 8,
      marginBottom: spacing.md,
    },
    pinActions: {
      flexDirection: "row",
      gap: 10,
      alignSelf: "stretch",
    },
    pinCancelBtn: {
      flex: 1,
      paddingVertical: 10,
      borderRadius: radius.md,
      alignItems: "center",
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    pinCancelText: {
      fontSize: 13,
      fontWeight: "600",
      color: colors.text.secondary,
    },
    pinSubmitBtn: {
      flex: 1,
      paddingVertical: 10,
      borderRadius: radius.md,
      alignItems: "center",
      backgroundColor: colors.accent.primary,
    },
    pinSubmitText: {
      fontSize: 13,
      fontWeight: "700",
      color: "#fff",
    },
  });
};

// ─── Export Route ─────────────────────────────────────────────────────────────

export default function BackupRestoreRoute() {
  return <BackupRestoreScreen />;
}

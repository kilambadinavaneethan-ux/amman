import { MaterialIcons } from "@expo/vector-icons";
import { useState } from "react";
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { useTheme } from "../../../app/context/ThemeContext";
import { StorageTestResult, testStorageAccess } from "../../services/firebase/firebaseConnectionService";

interface StorageOverviewProps {
  storageBucket: string;
  storageOk: boolean;
  cloudBackupsCount?: number;
}

export default function StorageOverview({
  storageBucket,
  storageOk,
  cloudBackupsCount,
}: StorageOverviewProps) {
  const { theme } = useTheme();
  const { colors, shadows } = theme;

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<StorageTestResult | null>(null);

  const handleTestStorage = async () => {
    setTesting(true);
    try {
      const res = await testStorageAccess();
      setTestResult(res);
      if (res.success) {
        Alert.alert("Storage Online", `Test upload and verification succeeded in ${res.latencyMs}ms.`);
      } else {
        Alert.alert("Storage Access Issue", res.error || "Could not verify storage access.");
      }
    } catch (err: any) {
      Alert.alert("Storage Error", err?.message || "Storage access test failed.");
    } finally {
      setTesting(false);
    }
  };

  return (
    <View style={[styles.card, shadows.card, { backgroundColor: colors.bg.card, borderColor: colors.border.subtle }]}>
      <View style={styles.header}>
        <View style={styles.headerTitleRow}>
          <MaterialIcons name="cloud-queue" size={24} color={colors.accent.success} />
          <Text style={[styles.title, { color: colors.text.primary }]}>Storage Overview & Buckets</Text>
        </View>
        <Pressable
          style={[styles.testBtn, { backgroundColor: `${colors.accent.primary}15`, borderColor: colors.accent.primary }]}
          onPress={handleTestStorage}
          disabled={testing}
        >
          {testing ? (
            <ActivityIndicator size="small" color={colors.accent.primary} />
          ) : (
            <>
              <MaterialIcons name="speed" size={16} color={colors.accent.primary} />
              <Text style={[styles.testBtnText, { color: colors.accent.primary }]}>Test Access</Text>
            </>
          )}
        </Pressable>
      </View>

      <View style={[styles.divider, { backgroundColor: colors.border.subtle }]} />

      <View style={styles.content}>
        <View style={styles.row}>
          <Text style={[styles.label, { color: colors.text.secondary }]}>Bucket Identifier:</Text>
          <Text style={[styles.value, { color: colors.text.primary }]} numberOfLines={1} ellipsizeMode="middle">
            {storageBucket || "hollow-block-app.firebasestorage.app"}
          </Text>
        </View>

        <View style={styles.row}>
          <Text style={[styles.label, { color: colors.text.secondary }]}>Gateway Status:</Text>
          <View style={styles.badgeWrap}>
            {storageOk ? (
              <View style={[styles.badge, { backgroundColor: `${colors.accent.success}1C` }]}>
                <Text style={[styles.badgeText, { color: colors.accent.success }]}>Active & Verified</Text>
              </View>
            ) : (
              <View style={[styles.badge, { backgroundColor: `${colors.accent.danger}1C` }]}>
                <Text style={[styles.badgeText, { color: colors.accent.danger }]}>Unavailable</Text>
              </View>
            )}
          </View>
        </View>

        {cloudBackupsCount !== undefined && (
          <View style={styles.row}>
            <Text style={[styles.label, { color: colors.text.secondary }]}>Cloud Backups:</Text>
            <Text style={[styles.value, { color: colors.text.primary }]}>
              {cloudBackupsCount} snapshot{cloudBackupsCount === 1 ? "" : "s"} stored
            </Text>
          </View>
        )}

        <View style={styles.row}>
          <Text style={[styles.label, { color: colors.text.secondary }]}>Security Rules:</Text>
          <Text style={[styles.value, { color: colors.text.primary }]}>Authenticated Access (Read/Write)</Text>
        </View>

        {testResult && (
          <View
            style={[
              styles.testResultBanner,
              {
                backgroundColor: testResult.success ? `${colors.accent.success}15` : `${colors.accent.danger}15`,
                borderColor: testResult.success ? colors.accent.success : colors.accent.danger,
              },
            ]}
          >
            <MaterialIcons
              name={testResult.success ? "check-circle" : "error"}
              size={18}
              color={testResult.success ? colors.accent.success : colors.accent.danger}
            />
            <Text
              style={[
                styles.testResultText,
                { color: testResult.success ? colors.accent.success : colors.accent.danger },
              ]}
            >
              {testResult.success
                ? `Storage Probe Verified: ${testResult.latencyMs}ms response time`
                : `Storage Probe Failed: ${testResult.error || "Access Denied"}`}
            </Text>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  headerTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  title: {
    fontSize: 16,
    fontWeight: "700",
  },
  testBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
  testBtnText: {
    fontSize: 12,
    fontWeight: "700",
  },
  divider: {
    height: 1,
    marginVertical: 14,
  },
  content: {
    gap: 10,
  },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  label: {
    fontSize: 13,
    fontWeight: "600",
  },
  value: {
    fontSize: 13,
    fontWeight: "500",
    maxWidth: "60%",
    textAlign: "right",
  },
  badgeWrap: {
    flexDirection: "row",
    alignItems: "center",
  },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  badgeText: {
    fontSize: 12,
    fontWeight: "700",
  },
  testResultBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    marginTop: 4,
  },
  testResultText: {
    fontSize: 12,
    fontWeight: "600",
    flex: 1,
  },
});

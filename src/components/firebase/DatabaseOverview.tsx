import React, { useState, useMemo } from "react";
import { View, Text, StyleSheet, ActivityIndicator, Pressable, TextInput } from "react-native";
import { MaterialIcons } from "@expo/vector-icons";
import { useTheme } from "../../../app/context/ThemeContext";
import { DatabaseStats } from "../../services/firebase/firebaseStatsService";
import { CollectionCategory } from "../../services/backupService";

interface DatabaseOverviewProps {
  stats: DatabaseStats | null;
  loading: boolean;
}

const CATEGORY_TABS: ("All" | CollectionCategory)[] = [
  "All",
  "Core Business",
  "Expenses & Ledger",
  "Workforce & Payroll",
  "Delivery & Logistics",
  "Operations & Stock",
  "Automations & Reminders",
  "Media & System",
];

export default function DatabaseOverview({ stats, loading }: DatabaseOverviewProps) {
  const { theme } = useTheme();
  const { colors, shadows } = theme;

  const [selectedCategory, setSelectedCategory] = useState<"All" | CollectionCategory>("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [isExpanded, setIsExpanded] = useState(false);

  // Filter collections by category and search term
  const filteredCollections = useMemo(() => {
    if (!stats?.collectionsList) return [];
    return stats.collectionsList.filter((col) => {
      const matchesCat = selectedCategory === "All" || col.category === selectedCategory;
      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        !q || col.label.toLowerCase().includes(q) || col.name.toLowerCase().includes(q);
      return matchesCat && matchesSearch;
    });
  }, [stats?.collectionsList, selectedCategory, searchQuery]);

  // Display top collections or slice based on expanded state
  const displayedCollections = isExpanded
    ? filteredCollections
    : filteredCollections.slice(0, 10);

  return (
    <View style={[styles.card, shadows.card, { backgroundColor: colors.bg.card, borderColor: colors.border.subtle }]}>
      <View style={styles.header}>
        <View style={styles.headerTitleRow}>
          <MaterialIcons name="storage" size={24} color={colors.accent.primary} />
          <Text style={[styles.title, { color: colors.text.primary }]}>Database Telemetry</Text>
        </View>
        <View style={[styles.totalBadge, { backgroundColor: `${colors.accent.primary}15`, borderColor: `${colors.accent.primary}30` }]}>
          <Text style={[styles.totalBadgeText, { color: colors.accent.primary }]}>
            {stats?.totalDocuments ?? 0} docs • {stats?.collectionsCount ?? 38} tables
          </Text>
        </View>
      </View>

      <View style={[styles.divider, { backgroundColor: colors.border.subtle }]} />

      {loading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="small" color={colors.accent.primary} />
          <Text style={[styles.loadingText, { color: colors.text.secondary }]}>
            Fetching document metrics across 38 tables...
          </Text>
        </View>
      ) : (
        <View>
          {/* Key Metrics Chips */}
          <View style={styles.metricsRow}>
            <View style={[styles.metricChip, { backgroundColor: colors.bg.primary, borderColor: colors.border.subtle }]}>
              <Text style={[styles.metricChipValue, { color: colors.accent.primary }]}>
                {stats?.totalDocuments ?? 0}
              </Text>
              <Text style={[styles.metricChipLabel, { color: colors.text.muted }]}>Total Records</Text>
            </View>
            <View style={[styles.metricChip, { backgroundColor: colors.bg.primary, borderColor: colors.border.subtle }]}>
              <Text style={[styles.metricChipValue, { color: colors.accent.success }]}>
                {stats?.activeCollectionsCount ?? 0}
              </Text>
              <Text style={[styles.metricChipLabel, { color: colors.text.muted }]}>Active Tables</Text>
            </View>
            <View style={[styles.metricChip, { backgroundColor: colors.bg.primary, borderColor: colors.border.subtle }]}>
              <Text style={[styles.metricChipValue, { color: colors.text.secondary }]}>
                {stats?.emptyCollectionsCount ?? 0}
              </Text>
              <Text style={[styles.metricChipLabel, { color: colors.text.muted }]}>Empty Tables</Text>
            </View>
          </View>

          {/* Top 5 Largest Collections Highlight */}
          {stats?.largestCollections && stats.largestCollections.length > 0 && (
            <View style={[styles.largestSection, { backgroundColor: colors.bg.primary, borderColor: colors.border.subtle }]}>
              <Text style={[styles.sectionSubtitle, { color: colors.text.secondary }]}>Top Collections by Volume</Text>
              <View style={styles.largestGrid}>
                {stats.largestCollections.map((col) => {
                  const percentage =
                    stats.totalDocuments > 0
                      ? Math.round((col.count / stats.totalDocuments) * 100)
                      : 0;
                  return (
                    <View key={col.key} style={styles.largestItem}>
                      <View style={styles.largestHeader}>
                        <Text style={[styles.largestName, { color: colors.text.primary }]} numberOfLines={1}>
                          {col.label}
                        </Text>
                        <Text style={[styles.largestCount, { color: colors.accent.primary }]}>
                          {col.count} ({percentage}%)
                        </Text>
                      </View>
                      <View style={[styles.progressBarBg, { backgroundColor: colors.border.subtle }]}>
                        <View
                          style={[
                            styles.progressBarFill,
                            {
                              width: `${Math.max(percentage, 5)}%`,
                              backgroundColor: colors.accent.primary,
                            },
                          ]}
                        />
                      </View>
                    </View>
                  );
                })}
              </View>
            </View>
          )}

          {/* Search Box */}
          <View style={[styles.searchBox, { backgroundColor: colors.bg.primary, borderColor: colors.border.subtle }]}>
            <MaterialIcons name="search" size={18} color={colors.text.muted} />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Search all 38 tables..."
              placeholderTextColor={colors.text.muted}
              style={[styles.searchInput, { color: colors.text.primary }]}
            />
            {searchQuery ? (
              <Pressable onPress={() => setSearchQuery("")}>
                <MaterialIcons name="cancel" size={16} color={colors.text.muted} />
              </Pressable>
            ) : null}
          </View>

          {/* Category Filter Tabs */}
          <View style={styles.categoryScroll}>
            {CATEGORY_TABS.map((cat) => {
              const isSelected = selectedCategory === cat;
              return (
                <Pressable
                  key={cat}
                  style={[
                    styles.catTab,
                    { backgroundColor: colors.bg.primary, borderColor: colors.border.subtle },
                    isSelected && { backgroundColor: `${colors.accent.primary}18`, borderColor: colors.accent.primary },
                  ]}
                  onPress={() => setSelectedCategory(cat)}
                >
                  <Text
                    style={[
                      styles.catTabText,
                      { color: colors.text.secondary },
                      isSelected && { color: colors.accent.primary, fontWeight: "700" },
                    ]}
                  >
                    {cat}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Collections Grid */}
          <View style={styles.grid}>
            {displayedCollections.length === 0 ? (
              <View style={styles.emptyWrap}>
                <Text style={[styles.emptyText, { color: colors.text.muted }]}>No collections match your filter.</Text>
              </View>
            ) : (
              displayedCollections.map((item, idx) => (
                <View
                  key={item.key}
                  style={[
                    styles.gridItem,
                    idx % 2 === 0 ? [styles.gridItemLeft, { borderRightColor: colors.border.subtle }] : null,
                  ]}
                >
                  <View style={[styles.iconWrap, { backgroundColor: `${colors.accent.primary}15` }]}>
                    <MaterialIcons name={item.icon as any} size={18} color={colors.accent.primary} />
                  </View>
                  <View style={styles.textWrap}>
                    <Text style={[styles.count, { color: colors.text.primary }]}>{item.count}</Text>
                    <Text style={[styles.label, { color: colors.text.muted }]} numberOfLines={1}>
                      {item.label}
                    </Text>
                  </View>
                </View>
              ))
            )}
          </View>

          {/* Expand / Collapse Button */}
          {filteredCollections.length > 10 && (
            <Pressable
              style={[styles.expandBtn, { borderColor: colors.border.subtle }]}
              onPress={() => setIsExpanded(!isExpanded)}
            >
              <Text style={[styles.expandBtnText, { color: colors.accent.primary }]}>
                {isExpanded ? "Show Top 10 Only" : `View All (${filteredCollections.length} tables)`}
              </Text>
              <MaterialIcons
                name={isExpanded ? "keyboard-arrow-up" : "keyboard-arrow-down"}
                size={18}
                color={colors.accent.primary}
              />
            </Pressable>
          )}
        </View>
      )}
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
  totalBadge: {
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  totalBadgeText: {
    fontSize: 11,
    fontWeight: "800",
  },
  divider: {
    height: 1,
    marginVertical: 14,
  },
  loadingContainer: {
    paddingVertical: 20,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    gap: 8,
  },
  loadingText: {
    fontSize: 13,
    fontWeight: "500",
  },
  metricsRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 12,
  },
  metricChip: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 6,
    alignItems: "center",
  },
  metricChipValue: {
    fontSize: 15,
    fontWeight: "800",
  },
  metricChipLabel: {
    fontSize: 10,
    fontWeight: "600",
    textTransform: "uppercase",
    marginTop: 2,
  },
  largestSection: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  sectionSubtitle: {
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  largestGrid: {
    gap: 6,
  },
  largestItem: {
    gap: 2,
  },
  largestHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
  },
  largestName: {
    fontSize: 11,
    fontWeight: "600",
    flex: 1,
    marginRight: 8,
  },
  largestCount: {
    fontSize: 11,
    fontWeight: "700",
  },
  progressBarBg: {
    height: 4,
    borderRadius: 2,
    overflow: "hidden",
  },
  progressBarFill: {
    height: "100%",
    borderRadius: 2,
  },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    height: 36,
    marginBottom: 8,
    gap: 6,
  },
  searchInput: {
    flex: 1,
    fontSize: 12,
  },
  categoryScroll: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginBottom: 12,
  },
  catTab: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  catTabText: {
    fontSize: 11,
    fontWeight: "600",
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    rowGap: 12,
  },
  gridItem: {
    width: "50%",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 2,
  },
  gridItemLeft: {
    paddingRight: 8,
    borderRightWidth: 1,
  },
  iconWrap: {
    padding: 8,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  textWrap: {
    flex: 1,
    justifyContent: "center",
  },
  count: {
    fontSize: 15,
    fontWeight: "800",
  },
  label: {
    fontSize: 11,
    fontWeight: "600",
  },
  emptyWrap: {
    width: "100%",
    paddingVertical: 16,
    alignItems: "center",
  },
  emptyText: {
    fontSize: 12,
  },
  expandBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingVertical: 8,
    borderTopWidth: 1,
    marginTop: 12,
  },
  expandBtnText: {
    fontSize: 12,
    fontWeight: "700",
  },
});

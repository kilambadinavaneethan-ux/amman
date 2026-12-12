import { MaterialIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { collection, onSnapshot } from 'firebase/firestore';
import React, { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  RefreshControl,
  Share as RNShare,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { db } from '../../src/config/firebase';
import {
  computeProductionReportData,
  DEFAULT_PRODUCTION_REPORT_CONFIG,
  exportProductionReportCsv,
  exportProductionReportPdf,
  formatCurrency,
  formatCurrencyCompact,
  formatDate,
  formatProductionReportWhatsApp,
  loadProductionReportConfig,
  printProductionReport,
  type ProductionLogSourceFilter,
  type ProductionReportConfig,
  type ProductionReportFilter,
  type ProductionTrendGranularity,
  type ProductionTrendPoint,
  type ProductionTrendProductItem,
  type ReportPeriod,
  saveProductionReportConfig,
  type UnifiedProductionLog,
} from '../../src/services/sharing/productionReportService';
import { useResponsive } from '../../utils/responsive';
import { BackButton } from '../../src/components/BackButton';
import EasyCalendarModal from '../../src/components/EasyCalendarModal';
import ProtectedRoute from '../../src/components/ProtectedRoute';
import { ItemContext } from '../../src/context/ItemContext';
import { OrderContext } from '../../src/context/OrderContext';
import { RawMaterialContext } from '../../src/context/RawMaterialContext';
import { useScrollRestoration } from '../../src/context/ScrollContext';
import { useTheme } from '../../src/context/ThemeContext';
import { UserContext } from '../../src/context/UserContext';
import { WorkerContext } from '../../src/context/WorkerContext';

const PERIOD_OPTIONS: {
  id: ReportPeriod;
  label: string;
  icon: keyof typeof MaterialIcons.glyphMap;
}[] = [
  { id: 'today', label: 'Today', icon: 'today' },
  { id: 'yesterday', label: 'Yesterday', icon: 'history' },
  { id: 'this_week', label: 'This Week', icon: 'date-range' },
  { id: 'last_week', label: 'Last Week', icon: 'event-repeat' },
  { id: 'this_month', label: 'This Month', icon: 'calendar-month' },
  { id: 'last_month', label: 'Last Month', icon: 'event-note' },
  { id: 'this_quarter', label: 'Quarterly', icon: 'bar-chart' },
  { id: 'this_year', label: 'Yearly', icon: 'calendar-today' },
  { id: 'all_time', label: 'All Time', icon: 'all-inclusive' },
  { id: 'custom', label: 'Custom', icon: 'tune' },
];

type ReportTabId = 'overview' | 'products' | 'workers' | 'materials' | 'logs';

const TAB_OPTIONS: {
  id: ReportTabId;
  label: string;
  icon: keyof typeof MaterialIcons.glyphMap;
}[] = [
  { id: 'overview', label: 'Overview', icon: 'insights' },
  { id: 'products', label: 'Products', icon: 'inventory-2' },
  { id: 'workers', label: 'Workers', icon: 'engineering' },
  { id: 'materials', label: 'Materials', icon: 'layers' },
  { id: 'logs', label: 'Logs', icon: 'receipt-long' },
];

const GRANULARITY_OPTIONS: {
  id: ProductionTrendGranularity;
  label: string;
  icon: keyof typeof MaterialIcons.glyphMap;
}[] = [
  { id: 'day', label: 'Day Wise', icon: 'today' },
  { id: 'month', label: 'Month Wise', icon: 'calendar-month' },
  { id: 'quarter', label: 'Quarter Wise', icon: 'pie-chart' },
  { id: 'year', label: 'Year Wise', icon: 'bar-chart' },
];

const SOURCE_FILTERS: { id: ProductionLogSourceFilter; label: string }[] = [
  { id: 'all', label: 'All Activity' },
  { id: 'stock_output', label: 'Stock Output' },
  { id: 'worker_shifts', label: 'Worker Shifts' },
  { id: 'material_used', label: 'Material Used' },
  { id: 'wastage', label: 'Wastage' },
];

const TARGET_PRESETS = [
  { label: '10k Units', val: '10000' },
  { label: '25k Units', val: '25000' },
  { label: '50k Units', val: '50000' },
  { label: '1 Lakh', val: '100000' },
  { label: '2 Lakh', val: '200000' },
  { label: '5 Lakh', val: '500000' },
];

function formatNumber(val: number): string {
  return Number(val || 0).toLocaleString('en-IN', {
    maximumFractionDigits: 2,
  });
}

function formatDateInputIso(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export default function ProductionReportScreen() {
  const { theme } = useTheme();
  const { colors, spacing } = theme;
  const { insets, kavBehavior, scrollBottomPadding, currencyKpiTextProps } = useResponsive();
  const styles = useMemo(() => getStyles(theme), [theme]);
  const router = useRouter();
  const { scrollViewRef, handleScroll, handleContentSizeChange } = useScrollRestoration(
    '/settings/production-reports'
  );

  // App Contexts
  const { items = [], loading: loadingItems } = (useContext(ItemContext) as any) || {};
  const { workers = [], allAttendance = [], loadingAttendance } =
    (useContext(WorkerContext) as any) || {};
  const { logs: rawMaterialLogs = [], loading: loadingRawLogs } =
    (useContext(RawMaterialContext) as any) || {};
  const { orders = [] } = (useContext(OrderContext) as any) || {};
  const { profile } = (useContext(UserContext) as any) || {};

  // Real-time item_stock_logs subscription
  const [itemStockLogs, setItemStockLogs] = useState<any[]>([]);
  const [loadingStockLogs, setLoadingStockLogs] = useState(true);

  useEffect(() => {
    setLoadingStockLogs(true);
    const unsubscribe = onSnapshot(
      collection(db, 'item_stock_logs'),
      (snapshot) => {
        const docs = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
        setItemStockLogs(docs);
        setLoadingStockLogs(false);
      },
      (err) => {
        console.warn('item_stock_logs listener error in ProductionReportScreen:', err);
        setLoadingStockLogs(false);
      }
    );
    return () => unsubscribe();
  }, []);

  // Config & Preferences State
  const [config, setConfig] = useState<ProductionReportConfig>(
    DEFAULT_PRODUCTION_REPORT_CONFIG
  );
  const [selectedPeriod, setSelectedPeriod] = useState<ReportPeriod>('this_month');
  const [trendGranularity, setTrendGranularity] =
    useState<ProductionTrendGranularity>('day');
  const [searchQuery, setSearchQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<ProductionLogSourceFilter>('all');
  const [activeTab, setActiveTab] = useState<ReportTabId>('overview');
  const [refreshing, setRefreshing] = useState(false);
  const [logsDisplayLimit, setLogsDisplayLimit] = useState(60);

  // Custom Date Range Modals
  const [customModalVisible, setCustomModalVisible] = useState(false);
  const [customStartInput, setCustomStartInput] = useState('');
  const [customEndInput, setCustomEndInput] = useState('');
  const [customStartDate, setCustomStartDate] = useState<Date | null>(null);
  const [customEndDate, setCustomEndDate] = useState<Date | null>(null);
  const [calendarTarget, setCalendarTarget] = useState<'start' | 'end' | null>(null);

  // Target & Settings Modals
  const [targetModalVisible, setTargetModalVisible] = useState(false);
  const [targetInput, setTargetInput] = useState('50000');
  const [settingsModalVisible, setSettingsModalVisible] = useState(false);

  // Drill-down Modals
  const [productsModalVisible, setProductsModalVisible] = useState(false);
  const [selectedTrendPoint, setSelectedTrendPoint] =
    useState<ProductionTrendPoint | null>(null);
  const [productsModalMode, setProductsModalMode] = useState<'trend' | 'all'>('trend');
  const [modalSearch, setModalSearch] = useState('');
  const [modalSortBy, setModalSortBy] = useState<'units' | 'value' | 'name'>('units');
  const [selectedLog, setSelectedLog] = useState<UnifiedProductionLog | null>(null);

  // Export Flags
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);

  useEffect(() => {
    loadProductionReportConfig().then((cfg) => {
      setConfig(cfg);
      if (cfg.defaultPeriod) {
        setSelectedPeriod(cfg.defaultPeriod);
      }
      setTargetInput(String(cfg.monthlyUnitTarget || 50000));
    });
  }, []);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    setTimeout(() => setRefreshing(false), 700);
  }, []);

  const filter: ProductionReportFilter = useMemo(
    () => ({
      period: selectedPeriod,
      customStartDate,
      customEndDate,
      searchQuery,
      sourceFilter,
    }),
    [selectedPeriod, customStartDate, customEndDate, searchQuery, sourceFilter]
  );

  const reportData = useMemo(
    () =>
      computeProductionReportData({
        items,
        itemStockLogs,
        workers,
        workerAttendance: allAttendance,
        rawMaterialLogs,
        orders,
        filter,
        config,
      }),
    [items, itemStockLogs, workers, allAttendance, rawMaterialLogs, orders, filter, config]
  );

  const currentTrends = useMemo(() => {
    switch (trendGranularity) {
      case 'month':
        return reportData.monthlyTrends;
      case 'quarter':
        return reportData.quarterlyTrends;
      case 'year':
        return reportData.yearlyTrends;
      case 'day':
      default:
        return reportData.dailyTrends;
    }
  }, [reportData, trendGranularity]);

  // Search-filtered list derivations for Products, Workers, and Materials tabs
  const qLower = searchQuery.trim().toLowerCase();

  const filteredProducts = useMemo(() => {
    if (!qLower) return reportData.productSummaries;
    return reportData.productSummaries.filter((p) =>
      p.itemName.toLowerCase().includes(qLower)
    );
  }, [reportData.productSummaries, qLower]);

  const filteredWorkers = useMemo(() => {
    if (!qLower) return reportData.workerSummaries;
    return reportData.workerSummaries.filter(
      (w) =>
        w.workerName.toLowerCase().includes(qLower) ||
        w.role.toLowerCase().includes(qLower) ||
        w.billingSystem.toLowerCase().includes(qLower)
    );
  }, [reportData.workerSummaries, qLower]);

  const filteredMaterials = useMemo(() => {
    if (!qLower) return reportData.materialSummaries;
    return reportData.materialSummaries.filter((m) =>
      m.materialName.toLowerCase().includes(qLower)
    );
  }, [reportData.materialSummaries, qLower]);

  const filteredWastage = useMemo(() => {
    if (!qLower) return reportData.wastageSummaries;
    return reportData.wastageSummaries.filter((w) =>
      w.itemName.toLowerCase().includes(qLower)
    );
  }, [reportData.wastageSummaries, qLower]);

  // Dynamic Target & Pacing Metrics scaled to the selected period
  const targetMetrics = useMemo(() => {
    const baseMonthlyTarget = Number(config.monthlyUnitTarget) || 50000;
    const now = new Date();
    const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const currentDay = now.getDate();

    let periodTarget = baseMonthlyTarget;
    let periodLabel = 'Monthly Production Goal';
    let daysInPeriod = daysInMonth;
    let daysPassed = Math.max(1, currentDay);
    let daysRemaining = Math.max(0, daysInMonth - currentDay);

    if (selectedPeriod === 'today' || selectedPeriod === 'yesterday') {
      periodTarget = Math.max(1, Math.round(baseMonthlyTarget / daysInMonth));
      periodLabel =
        selectedPeriod === 'today' ? "Today's Unit Target" : "Yesterday's Unit Target";
      daysInPeriod = 1;
      daysPassed = 1;
      daysRemaining = selectedPeriod === 'today' ? 1 : 0;
    } else if (selectedPeriod === 'this_week' || selectedPeriod === 'last_week') {
      periodTarget = Math.max(1, Math.round(baseMonthlyTarget / 4.33));
      periodLabel =
        selectedPeriod === 'this_week' ? "This Week's Goal" : "Last Week's Target";
      daysInPeriod = 7;
      daysRemaining = selectedPeriod === 'this_week' ? Math.max(1, 7 - now.getDay()) : 0;
      daysPassed = Math.max(1, 7 - daysRemaining);
    } else if (selectedPeriod === 'this_quarter') {
      periodTarget = baseMonthlyTarget * 3;
      periodLabel = 'Quarterly Production Goal';
      const qStartMonth = Math.floor(now.getMonth() / 3) * 3;
      const qStart = new Date(now.getFullYear(), qStartMonth, 1);
      const qEnd = new Date(now.getFullYear(), qStartMonth + 3, 0);
      daysInPeriod = 91;
      daysPassed = Math.max(1, Math.round((now.getTime() - qStart.getTime()) / 86400000));
      daysRemaining = Math.max(1, Math.round((qEnd.getTime() - now.getTime()) / 86400000));
    } else if (selectedPeriod === 'this_year') {
      periodTarget = baseMonthlyTarget * 12;
      periodLabel = 'Annual Production Goal';
      const yStart = new Date(now.getFullYear(), 0, 1);
      const yEnd = new Date(now.getFullYear(), 11, 31);
      daysInPeriod = 365;
      daysPassed = Math.max(1, Math.round((now.getTime() - yStart.getTime()) / 86400000));
      daysRemaining = Math.max(1, Math.round((yEnd.getTime() - now.getTime()) / 86400000));
    } else if (selectedPeriod === 'last_month') {
      periodTarget = baseMonthlyTarget;
      periodLabel = "Last Month's Target";
      daysPassed = daysInMonth;
      daysRemaining = 0;
    } else if (selectedPeriod === 'all_time') {
      periodTarget = baseMonthlyTarget * 12;
      periodLabel = 'All-Time Production Target';
      daysInPeriod = 365;
      daysPassed = 365;
      daysRemaining = 0;
    } else if (selectedPeriod === 'custom' && customStartDate && customEndDate) {
      const daysCount = Math.max(
        1,
        Math.round((customEndDate.getTime() - customStartDate.getTime()) / 86400000) + 1
      );
      periodTarget = Math.max(1, Math.round((baseMonthlyTarget / 30) * daysCount));
      periodLabel = `Custom Goal (${daysCount}d)`;
      daysInPeriod = daysCount;
      daysRemaining = Math.max(
        0,
        Math.round((customEndDate.getTime() - now.getTime()) / 86400000)
      );
      daysPassed = Math.max(1, daysCount - daysRemaining);
    }

    const produced = reportData.metrics.netUnitsProduced;
    const achievedPercent = periodTarget > 0 ? (produced / periodTarget) * 100 : 0;
    const progressClamped = Math.min(100, Math.max(0, Math.round(achievedPercent)));
    const isGoalMet = produced >= periodTarget;
    const deficit = isGoalMet ? 0 : Math.max(0, periodTarget - produced);
    const surplus = isGoalMet ? produced - periodTarget : 0;

    const expectedPacePct =
      daysInPeriod > 0 ? Math.min(100, (daysPassed / daysInPeriod) * 100) : 100;
    const expectedUnitsToDate = (periodTarget * expectedPacePct) / 100;
    const paceDiff = produced - expectedUnitsToDate;

    let paceLabel = 'Pacing Steady';
    let paceColor = colors.accent.primary;
    let paceIcon: keyof typeof MaterialIcons.glyphMap = 'check-circle';

    if (isGoalMet) {
      paceLabel = 'Goal Achieved!';
      paceColor = colors.accent.success;
      paceIcon = 'emoji-events';
    } else if (paceDiff >= periodTarget * 0.05) {
      paceLabel = `Ahead by ${formatNumber(Math.round(paceDiff))} u`;
      paceColor = colors.accent.success;
      paceIcon = 'trending-up';
    } else if (paceDiff <= -periodTarget * 0.05) {
      paceLabel = `Behind by ${formatNumber(Math.round(Math.abs(paceDiff)))} u`;
      paceColor = colors.accent.danger;
      paceIcon = 'trending-down';
    }

    const dailyRunRateNeeded =
      !isGoalMet && daysRemaining > 0 ? Math.ceil(deficit / Math.max(1, daysRemaining)) : 0;
    const currentDailyRate = daysPassed > 0 ? produced / daysPassed : produced;
    const projectedTotal =
      daysRemaining > 0 ? Math.round(produced + currentDailyRate * daysRemaining) : produced;

    return {
      periodTarget,
      periodLabel,
      produced,
      achievedPercent,
      progressClamped,
      isGoalMet,
      deficit,
      surplus,
      daysRemaining,
      paceLabel,
      paceColor,
      paceIcon,
      dailyRunRateNeeded,
      projectedTotal,
    };
  }, [
    config.monthlyUnitTarget,
    selectedPeriod,
    customStartDate,
    customEndDate,
    reportData.metrics.netUnitsProduced,
    colors,
  ]);

  const companyData = useMemo(
    () => ({
      name: profile?.businessName || 'Business Suite Enterprise',
      businessName: profile?.businessName || 'Business Suite Enterprise',
      phone: profile?.phone || profile?.mobile || '',
      email: profile?.email || '',
      address: profile?.address || '',
    }),
    [profile]
  );

  // Export & Share Handlers
  const handleExportPdf = async () => {
    setExportingPdf(true);
    try {
      await exportProductionReportPdf(reportData, companyData, config);
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportCsv = async () => {
    setExportingCsv(true);
    try {
      await exportProductionReportCsv(reportData, companyData, config);
    } finally {
      setExportingCsv(false);
    }
  };

  const handlePrint = async () => {
    await printProductionReport(reportData, companyData, config);
  };

  const handleShareWhatsApp = async () => {
    try {
      const message = formatProductionReportWhatsApp(reportData, companyData, config);
      await RNShare.share({
        message,
        title: `Production Report (${reportData.formattedDateRange})`,
      });
    } catch (e: any) {
      Alert.alert('Share Error', e?.message || 'Failed to share production summary');
    }
  };

  const handleSaveTarget = async () => {
    const parsed = parseFloat(targetInput);
    if (isNaN(parsed) || parsed <= 0) {
      Alert.alert('Invalid Target', 'Please enter a valid positive unit target.');
      return;
    }
    const updated: ProductionReportConfig = { ...config, monthlyUnitTarget: parsed };
    setConfig(updated);
    await saveProductionReportConfig(updated);
    setTargetModalVisible(false);
    Alert.alert(
      'Target Saved',
      `Monthly production target set to ${formatNumber(parsed)} units.`
    );
  };

  const handleApplyCustomDates = () => {
    if (!customStartInput || !customEndInput) {
      Alert.alert('Missing Dates', 'Please choose both Start Date and End Date.');
      return;
    }
    const start = new Date(customStartInput);
    const end = new Date(customEndInput);
    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      Alert.alert('Invalid Date Format', 'Please enter dates in YYYY-MM-DD format.');
      return;
    }
    if (start > end) {
      Alert.alert('Invalid Range', 'Start date cannot be after end date.');
      return;
    }
    setCustomStartDate(start);
    setCustomEndDate(end);
    setSelectedPeriod('custom');
    setCustomModalVisible(false);
  };

  const handleOpenTrendProductsModal = useCallback((trend: ProductionTrendPoint | null) => {
    setSelectedTrendPoint(trend);
    setProductsModalMode(trend ? 'trend' : 'all');
    setModalSearch('');
    setModalSortBy('units');
    setProductsModalVisible(true);
  }, []);

  const displayedModalProducts = useMemo(() => {
    const sourceList: ProductionTrendProductItem[] =
      productsModalMode === 'trend' && selectedTrendPoint
        ? selectedTrendPoint.productSummaries
        : reportData.productSummaries.map((p) => ({
            itemId: p.itemId,
            itemName: p.itemName,
            netUnits: p.netUnitsProduced,
            bagsEquivalent: p.bagsEquivalent,
            estValue: p.estOutputValue,
            entriesCount: p.entriesCount,
            sharePercent: p.sharePercent,
          }));

    let list = sourceList;
    if (modalSearch.trim()) {
      const mq = modalSearch.trim().toLowerCase();
      list = list.filter((p) => p.itemName.toLowerCase().includes(mq));
    }

    return [...list].sort((a, b) => {
      if (modalSortBy === 'value') return b.estValue - a.estValue;
      if (modalSortBy === 'name') return a.itemName.localeCompare(b.itemName);
      return b.netUnits - a.netUnits;
    });
  }, [
    productsModalMode,
    selectedTrendPoint,
    reportData.productSummaries,
    modalSearch,
    modalSortBy,
  ]);

  const modalTotals = useMemo(() => {
    const base =
      productsModalMode === 'trend' && selectedTrendPoint
        ? selectedTrendPoint.productSummaries
        : reportData.productSummaries.map((p) => ({
            netUnits: p.netUnitsProduced,
            estValue: p.estOutputValue,
          }));
    const units = base.reduce((acc, p) => acc + p.netUnits, 0);
    const value = base.reduce((acc, p) => acc + p.estValue, 0);
    return { units, value, count: base.length };
  }, [productsModalMode, selectedTrendPoint, reportData.productSummaries]);

  const isLoading = loadingItems && loadingStockLogs && loadingAttendance && loadingRawLogs;
  const { metrics } = reportData;

  const displayedLogs = useMemo(
    () => reportData.unifiedLogs.slice(0, logsDisplayLimit),
    [reportData.unifiedLogs, logsDisplayLimit]
  );

  return (
    <ProtectedRoute>
      <View style={styles.screen}>
        {/* Top App Header */}
        <View style={styles.topHeader}>
          <View style={styles.headerLeft}>
            <BackButton label="Settings" onPress={() => router.back()} />
            <View style={styles.headerTitleWrap}>
              <Text style={styles.headerTitle} numberOfLines={1} ellipsizeMode="tail">
                Production Report
              </Text>
              <Text style={styles.headerSubtitle} numberOfLines={1} ellipsizeMode="tail">
                {reportData.formattedDateRange}
              </Text>
            </View>
          </View>

          <Pressable
            style={({ pressed }) => [styles.headerSettingsBtn, pressed && styles.btnPressed]}
            onPress={() => setSettingsModalVisible(true)}
            accessibilityLabel="Production Report Preferences"
          >
            <MaterialIcons name="tune" size={20} color={colors.text.primary} />
          </Pressable>
        </View>

        {isLoading ? (
          <View style={styles.loadingWrap}>
            <ActivityIndicator size="large" color={colors.accent.primary} />
            <Text style={styles.loadingText}>Analyzing production metrics...</Text>
          </View>
        ) : (
          <ScrollView
            ref={scrollViewRef}
            style={styles.container}
            contentContainerStyle={[
              styles.scrollContent,
              { paddingBottom: Math.max(scrollBottomPadding, 36) },
            ]}
            showsVerticalScrollIndicator={false}
            scrollEventThrottle={32}
            onScroll={handleScroll}
            onContentSizeChange={handleContentSizeChange}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={handleRefresh}
                colors={[colors.accent.primary]}
              />
            }
          >
            {/* Quick Action & Export Toolbar */}
            <View style={styles.actionToolbarContainer}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.actionToolbarScroll}
              >
                <Pressable
                  style={({ pressed }) => [
                    styles.actionToolbarCard,
                    styles.actionPdfCard,
                    pressed && styles.btnPressed,
                  ]}
                  onPress={handleExportPdf}
                  disabled={exportingPdf}
                >
                  {exportingPdf ? (
                    <ActivityIndicator size="small" color={colors.accent.primary} />
                  ) : (
                    <View
                      style={[
                        styles.actionIconCircle,
                        { backgroundColor: `${colors.accent.primary}18` },
                      ]}
                    >
                      <MaterialIcons
                        name="picture-as-pdf"
                        size={18}
                        color={colors.accent.primary}
                      />
                    </View>
                  )}
                  <View>
                    <Text
                      style={[styles.actionToolbarTitle, { color: colors.accent.primary }]}
                    >
                      Export PDF
                    </Text>
                    <Text style={styles.actionToolbarSub}>Official Report</Text>
                  </View>
                </Pressable>

                <Pressable
                  style={({ pressed }) => [
                    styles.actionToolbarCard,
                    styles.actionCsvCard,
                    pressed && styles.btnPressed,
                  ]}
                  onPress={handleExportCsv}
                  disabled={exportingCsv}
                >
                  {exportingCsv ? (
                    <ActivityIndicator size="small" color={colors.accent.success} />
                  ) : (
                    <View
                      style={[
                        styles.actionIconCircle,
                        { backgroundColor: `${colors.accent.success}18` },
                      ]}
                    >
                      <MaterialIcons
                        name="grid-on"
                        size={18}
                        color={colors.accent.success}
                      />
                    </View>
                  )}
                  <View>
                    <Text
                      style={[styles.actionToolbarTitle, { color: colors.accent.success }]}
                    >
                      Excel / CSV
                    </Text>
                    <Text style={styles.actionToolbarSub}>Spreadsheet</Text>
                  </View>
                </Pressable>

                <Pressable
                  style={({ pressed }) => [
                    styles.actionToolbarCard,
                    styles.actionWaCard,
                    pressed && styles.btnPressed,
                  ]}
                  onPress={handleShareWhatsApp}
                >
                  <View
                    style={[styles.actionIconCircle, { backgroundColor: '#25D36618' }]}
                  >
                    <MaterialIcons name="share" size={18} color="#25D366" />
                  </View>
                  <View>
                    <Text style={[styles.actionToolbarTitle, { color: '#16a34a' }]}>
                      WhatsApp
                    </Text>
                    <Text style={styles.actionToolbarSub}>Summary</Text>
                  </View>
                </Pressable>

                <Pressable
                  style={({ pressed }) => [
                    styles.actionToolbarCard,
                    pressed && styles.btnPressed,
                  ]}
                  onPress={handlePrint}
                >
                  <View
                    style={[
                      styles.actionIconCircle,
                      { backgroundColor: `${colors.text.secondary}15` },
                    ]}
                  >
                    <MaterialIcons name="print" size={18} color={colors.text.primary} />
                  </View>
                  <View>
                    <Text style={styles.actionToolbarTitle}>Print</Text>
                    <Text style={styles.actionToolbarSub}>Paper / POS</Text>
                  </View>
                </Pressable>

                <Pressable
                  style={({ pressed }) => [
                    styles.actionToolbarCard,
                    pressed && styles.btnPressed,
                  ]}
                  onPress={() => setSettingsModalVisible(true)}
                >
                  <View
                    style={[
                      styles.actionIconCircle,
                      { backgroundColor: `${colors.accent.primary}12` },
                    ]}
                  >
                    <MaterialIcons name="tune" size={18} color={colors.accent.primary} />
                  </View>
                  <View>
                    <Text style={styles.actionToolbarTitle}>Preferences</Text>
                    <Text style={styles.actionToolbarSub}>Cost & Goal</Text>
                  </View>
                </Pressable>
              </ScrollView>
            </View>

            {/* Time Period Selector Chips */}
            <View style={styles.periodContainer}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.periodScroll}
              >
                {PERIOD_OPTIONS.map((item) => {
                  const isSelected = selectedPeriod === item.id;
                  return (
                    <Pressable
                      key={item.id}
                      style={[
                        styles.periodChip,
                        isSelected && styles.periodChipActive,
                      ]}
                      onPress={() => {
                        if (item.id === 'custom') {
                          if (!customStartInput) {
                            const end = new Date();
                            const start = new Date();
                            start.setDate(start.getDate() - 30);
                            setCustomStartInput(formatDateInputIso(start));
                            setCustomEndInput(formatDateInputIso(end));
                          }
                          setCustomModalVisible(true);
                        } else {
                          setSelectedPeriod(item.id);
                        }
                      }}
                    >
                      <MaterialIcons
                        name={item.icon}
                        size={15}
                        color={isSelected ? '#FFFFFF' : colors.text.secondary}
                      />
                      <Text
                        style={[
                          styles.periodChipText,
                          isSelected && styles.periodChipTextActive,
                        ]}
                      >
                        {item.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>

            {/* Search Bar */}
            <View style={styles.filterSection}>
              <View style={styles.searchBar}>
                <MaterialIcons name="search" size={18} color={colors.text.muted} />
                <TextInput
                  style={styles.searchInput}
                  placeholder="Search products, workers, raw materials, notes..."
                  placeholderTextColor={colors.text.muted}
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  clearButtonMode="while-editing"
                />
                {searchQuery.length > 0 && (
                  <Pressable onPress={() => setSearchQuery('')} hitSlop={8}>
                    <MaterialIcons name="close" size={16} color={colors.text.muted} />
                  </Pressable>
                )}
              </View>
            </View>

            {/* Navigation Tabs */}
            <View style={styles.tabNavContainer}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.tabNavScroll}
              >
                {TAB_OPTIONS.map((tab) => {
                  const isTabActive = activeTab === tab.id;
                  return (
                    <Pressable
                      key={tab.id}
                      style={[
                        styles.tabNavItem,
                        isTabActive && styles.tabNavItemActive,
                      ]}
                      onPress={() => setActiveTab(tab.id)}
                    >
                      <MaterialIcons
                        name={tab.icon}
                        size={16}
                        color={
                          isTabActive ? colors.accent.primary : colors.text.secondary
                        }
                      />
                      <Text
                        style={[
                          styles.tabNavText,
                          isTabActive && styles.tabNavTextActive,
                        ]}
                      >
                        {tab.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>

            {/* TAB 1: OVERVIEW */}
            {activeTab === 'overview' && (
              <View style={styles.tabContent}>
                {/* Production Target & Pacing Card */}
                <View style={styles.targetCard}>
                  <View style={styles.targetHeader}>
                    <View style={styles.targetHeaderLeft}>
                      <View
                        style={[
                          styles.targetIconWrap,
                          {
                            backgroundColor: targetMetrics.isGoalMet
                              ? `${colors.accent.success}18`
                              : `${colors.accent.primary}15`,
                          },
                        ]}
                      >
                        <MaterialIcons
                          name={targetMetrics.isGoalMet ? 'emoji-events' : 'track-changes'}
                          size={19}
                          color={
                            targetMetrics.isGoalMet
                              ? colors.accent.success
                              : colors.accent.primary
                          }
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.targetTitle} numberOfLines={1}>
                          {targetMetrics.periodLabel}
                        </Text>
                        <Text style={styles.targetSub} numberOfLines={1}>
                          {formatNumber(targetMetrics.produced)} /{' '}
                          {formatNumber(targetMetrics.periodTarget)} units
                        </Text>
                      </View>
                    </View>

                    <View style={styles.targetHeaderRight}>
                      <View
                        style={[
                          styles.targetAchievedBadge,
                          {
                            backgroundColor: targetMetrics.isGoalMet
                              ? `${colors.accent.success}18`
                              : `${colors.accent.primary}15`,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.targetAchievedText,
                            {
                              color: targetMetrics.isGoalMet
                                ? colors.accent.success
                                : colors.accent.primary,
                            },
                          ]}
                        >
                          {Math.round(targetMetrics.achievedPercent)}%
                        </Text>
                      </View>
                      <Pressable
                        style={styles.editTargetBtn}
                        onPress={() => {
                          setTargetInput(String(config.monthlyUnitTarget || 50000));
                          setTargetModalVisible(true);
                        }}
                      >
                        <MaterialIcons
                          name="edit"
                          size={13}
                          color={colors.accent.primary}
                        />
                        <Text style={styles.editTargetText}>Goal</Text>
                      </Pressable>
                    </View>
                  </View>

                  {/* Milestone Progress Bar */}
                  <View style={styles.progressBarWrapper}>
                    <View style={styles.progressBarTrack}>
                      <View
                        style={[
                          styles.progressBarFill,
                          {
                            width: `${targetMetrics.progressClamped}%`,
                            backgroundColor: targetMetrics.isGoalMet
                              ? colors.accent.success
                              : colors.accent.primary,
                          },
                        ]}
                      />
                      {[25, 50, 75].map((tick) => (
                        <View
                          key={tick}
                          style={[styles.milestoneTick, { left: `${tick}%` }]}
                        />
                      ))}
                    </View>
                    <View style={styles.milestoneLabelsRow}>
                      <Text style={styles.milestoneLabel}>0%</Text>
                      <Text style={styles.milestoneLabel}>25%</Text>
                      <Text style={styles.milestoneLabel}>50%</Text>
                      <Text style={styles.milestoneLabel}>75%</Text>
                      <Text style={styles.milestoneLabel}>100%</Text>
                    </View>
                  </View>

                  {/* Pacing Status Banner */}
                  <View
                    style={[
                      styles.pacingBanner,
                      {
                        backgroundColor: `${targetMetrics.paceColor}10`,
                        borderColor: `${targetMetrics.paceColor}28`,
                      },
                    ]}
                  >
                    <View style={styles.pacingLeft}>
                      <MaterialIcons
                        name={targetMetrics.paceIcon}
                        size={15}
                        color={targetMetrics.paceColor}
                      />
                      <Text
                        style={[
                          styles.pacingStatusText,
                          { color: targetMetrics.paceColor },
                        ]}
                      >
                        {targetMetrics.paceLabel}
                      </Text>
                    </View>
                    <Text style={styles.pacingProjectedText}>
                      Proj: {formatNumber(targetMetrics.projectedTotal)} u
                    </Text>
                  </View>

                  {/* Target Sub-metrics */}
                  <View style={styles.targetMetricsGrid}>
                    <View style={styles.targetMetricBox}>
                      <Text style={styles.targetMetricLabel}>AVG / DAY</Text>
                      <Text style={styles.targetMetricVal}>
                        {formatNumber(metrics.avgDailyUnits)}
                      </Text>
                      <Text style={styles.targetMetricSub}>
                        {metrics.activeProductionDays} active d
                      </Text>
                    </View>
                    <View style={styles.targetMetricBox}>
                      <Text style={styles.targetMetricLabel}>
                        {targetMetrics.isGoalMet ? 'SURPLUS' : 'REMAINING'}
                      </Text>
                      <Text
                        style={[
                          styles.targetMetricVal,
                          {
                            color: targetMetrics.isGoalMet
                              ? colors.accent.success
                              : colors.accent.warning,
                          },
                        ]}
                      >
                        {targetMetrics.isGoalMet
                          ? `+${formatNumber(targetMetrics.surplus)}`
                          : formatNumber(targetMetrics.deficit)}
                      </Text>
                      <Text style={styles.targetMetricSub}>units</Text>
                    </View>
                    <View style={styles.targetMetricBox}>
                      <Text style={styles.targetMetricLabel}>NEEDED / DAY</Text>
                      <Text style={styles.targetMetricVal}>
                        {targetMetrics.isGoalMet
                          ? 'Done'
                          : targetMetrics.daysRemaining > 0
                            ? formatNumber(targetMetrics.dailyRunRateNeeded)
                            : '-'}
                      </Text>
                      <Text style={styles.targetMetricSub}>
                        {targetMetrics.daysRemaining}d left
                      </Text>
                    </View>
                  </View>
                </View>

                {/* Primary 2x2 Executive KPI Grid */}
                <View style={styles.kpiGrid}>
                  <View style={[styles.kpiCard, styles.kpiCardSuccess]}>
                    <View style={styles.kpiTopRow}>
                      <Text style={styles.kpiLabel}>NET PRODUCED</Text>
                      <View
                        style={[
                          styles.growthBadge,
                          {
                            backgroundColor:
                              metrics.growthPercent >= 0 ? '#DCFCE7' : '#FEE2E2',
                          },
                        ]}
                      >
                        <MaterialIcons
                          name={
                            metrics.growthPercent >= 0
                              ? 'arrow-upward'
                              : 'arrow-downward'
                          }
                          size={10}
                          color={
                            metrics.growthPercent >= 0 ? '#166534' : '#991B1B'
                          }
                        />
                        <Text
                          style={[
                            styles.growthText,
                            {
                              color:
                                metrics.growthPercent >= 0 ? '#166534' : '#991B1B',
                            },
                          ]}
                        >
                          {Math.abs(metrics.growthPercent).toFixed(1)}%
                        </Text>
                      </View>
                    </View>
                    <Text
                      style={[styles.kpiValue, { color: colors.accent.success }]}
                      {...currencyKpiTextProps}
                    >
                      {formatNumber(metrics.netUnitsProduced)} u
                    </Text>
                    <Text style={styles.kpiFooterText} numberOfLines={1}>
                      +{formatNumber(metrics.grossUnitsAdded)} added
                      {metrics.rollbackUnits > 0
                        ? ` • -${formatNumber(metrics.rollbackUnits)} rev`
                        : ''}
                    </Text>
                  </View>

                  <View style={[styles.kpiCard, styles.kpiCardPrimary]}>
                    <View style={styles.kpiTopRow}>
                      <Text style={styles.kpiLabel}>BAGS & SHIFTS</Text>
                      <MaterialIcons
                        name="engineering"
                        size={15}
                        color={colors.accent.primary}
                      />
                    </View>
                    <Text
                      style={[styles.kpiValue, { color: colors.accent.primary }]}
                      {...currencyKpiTextProps}
                    >
                      {formatNumber(metrics.totalBagsProduced)} bags
                    </Text>
                    <Text style={styles.kpiFooterText} numberOfLines={1}>
                      {metrics.totalShiftsCount} shifts • {reportData.activeUnitsPerBag} u/bag
                    </Text>
                  </View>

                  <View style={styles.kpiCard}>
                    <View style={styles.kpiTopRow}>
                      <Text style={styles.kpiLabel}>EST. OUTPUT VALUE</Text>
                      <MaterialIcons
                        name="monetization-on"
                        size={15}
                        color={colors.accent.info}
                      />
                    </View>
                    <Text style={styles.kpiValue} {...currencyKpiTextProps}>
                      {formatCurrency(metrics.estOutputValue)}
                    </Text>
                    <Text style={styles.kpiFooterText} numberOfLines={1}>
                      Margin: {formatCurrencyCompact(metrics.estGrossMargin)} (
                      {metrics.estMarginPercent.toFixed(1)}%)
                    </Text>
                  </View>

                  <View style={[styles.kpiCard, styles.kpiCardWarn]}>
                    <View style={styles.kpiTopRow}>
                      <Text style={styles.kpiLabel}>PROD. COST</Text>
                      <MaterialIcons
                        name="payments"
                        size={15}
                        color={colors.accent.warning}
                      />
                    </View>
                    <Text
                      style={[styles.kpiValue, { color: colors.accent.warning }]}
                      {...currencyKpiTextProps}
                    >
                      {formatCurrency(metrics.totalProductionCost)}
                    </Text>
                    <Text style={styles.kpiFooterText} numberOfLines={1}>
                      Unit Cost: {formatCurrency(metrics.costPerUnit)}
                    </Text>
                  </View>
                </View>

                {/* Unit Economics & Sales Balance Strip */}
                <View style={styles.financialGrid}>
                  <View style={styles.financialCard}>
                    <View style={styles.financialCardHeader}>
                      <MaterialIcons
                        name="layers"
                        size={14}
                        color={colors.accent.warning}
                      />
                      <Text style={styles.stripLabel}>Raw Material Cost</Text>
                    </View>
                    <Text style={styles.stripValue}>
                      {formatCurrency(metrics.totalMaterialCost)}
                    </Text>
                    <Text style={styles.stripSub}>
                      {formatNumber(metrics.totalMaterialQtyUsed)} units consumed
                    </Text>
                  </View>

                  <View style={styles.financialCard}>
                    <View style={styles.financialCardHeader}>
                      <MaterialIcons
                        name="groups"
                        size={14}
                        color={colors.accent.primary}
                      />
                      <Text style={styles.stripLabel}>Direct Labor Cost</Text>
                    </View>
                    <Text style={styles.stripValue}>
                      {formatCurrency(metrics.directLaborCost)}
                    </Text>
                    <Text style={styles.stripSub}>
                      {config.includeTimeBasedLaborInCost
                        ? 'All active shifts'
                        : 'Piece-rate shifts'}
                    </Text>
                  </View>

                  <View style={styles.financialCard}>
                    <View style={styles.financialCardHeader}>
                      <MaterialIcons
                        name="local-shipping"
                        size={14}
                        color={colors.accent.info}
                      />
                      <Text style={styles.stripLabel}>Produced vs Sold</Text>
                    </View>
                    <Text
                      style={[
                        styles.stripValue,
                        {
                          color:
                            metrics.netInventoryDelta >= 0
                              ? colors.accent.success
                              : colors.accent.danger,
                        },
                      ]}
                    >
                      {metrics.netInventoryDelta >= 0 ? '+' : ''}
                      {formatNumber(metrics.netInventoryDelta)} u
                    </Text>
                    <Text style={styles.stripSub}>
                      Sold: {formatNumber(metrics.unitsDispatched)} u (
                      {metrics.productionCoverageRatio.toFixed(0)}% cover)
                    </Text>
                  </View>

                  <View style={styles.financialCard}>
                    <View style={styles.financialCardHeader}>
                      <MaterialIcons
                        name="recycling"
                        size={14}
                        color={colors.accent.success}
                      />
                      <Text style={styles.stripLabel}>
                        {config.includeWastageInReports
                          ? 'Wastage & Scrap'
                          : 'Finished Stock'}
                      </Text>
                    </View>
                    <Text style={styles.stripValue}>
                      {config.includeWastageInReports
                        ? `${formatNumber(metrics.netWastageUnits)} u`
                        : `${formatNumber(metrics.currentFinishedStockUnits)} u`}
                    </Text>
                    <Text style={styles.stripSub}>
                      {config.includeWastageInReports
                        ? `Est. ${formatCurrency(metrics.estWastageValue)}`
                        : `Val: ${formatCurrencyCompact(metrics.currentFinishedStockValue)}`}
                    </Text>
                  </View>
                </View>

                {/* Production Activity Timeline */}
                <View style={styles.sectionCard}>
                  <View style={styles.sectionHeader}>
                    <View style={styles.sectionTitleWrap}>
                      <MaterialIcons
                        name="auto-graph"
                        size={18}
                        color={colors.accent.success}
                      />
                      <Text style={styles.sectionTitle}>Production Timeline</Text>
                    </View>
                    <Pressable
                      style={styles.timelineSummaryHeaderBtn}
                      onPress={() => handleOpenTrendProductsModal(null)}
                    >
                      <MaterialIcons
                        name="inventory-2"
                        size={13}
                        color={colors.accent.primary}
                      />
                      <Text style={styles.timelineSummaryHeaderBtnText}>
                        All Products
                      </Text>
                    </Pressable>
                  </View>

                  <View style={styles.timelineSubHeader}>
                    <Text style={styles.sectionMeta}>
                      {currentTrends.length}{' '}
                      {trendGranularity === 'day'
                        ? 'Active Days'
                        : trendGranularity === 'month'
                          ? 'Active Months'
                          : trendGranularity === 'quarter'
                            ? 'Active Quarters'
                            : 'Active Years'}
                    </Text>
                    <View style={styles.timelineTapHint}>
                      <MaterialIcons
                        name="touch-app"
                        size={13}
                        color={colors.accent.primary}
                      />
                      <Text style={styles.timelineTapHintText}>
                        Tap row for product breakdown
                      </Text>
                    </View>
                  </View>

                  <View style={styles.granularityContainer}>
                    {GRANULARITY_OPTIONS.map((g) => {
                      const isGActive = trendGranularity === g.id;
                      return (
                        <Pressable
                          key={g.id}
                          style={[
                            styles.granularityPill,
                            isGActive && styles.granularityPillActive,
                          ]}
                          onPress={() => setTrendGranularity(g.id)}
                        >
                          <MaterialIcons
                            name={g.icon}
                            size={13}
                            color={isGActive ? '#FFFFFF' : colors.text.secondary}
                          />
                          <Text
                            style={[
                              styles.granularityText,
                              isGActive && styles.granularityTextActive,
                            ]}
                          >
                            {g.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  {currentTrends.length === 0 ? (
                    <View style={styles.emptyWrap}>
                      <MaterialIcons
                        name="precision-manufacturing"
                        size={32}
                        color={colors.text.muted}
                      />
                      <Text style={styles.emptyText}>
                        No production output recorded for this timeframe.
                      </Text>
                    </View>
                  ) : (
                    <View style={styles.trendList}>
                      {currentTrends.map((trend) => {
                        const maxUnits = Math.max(
                          1,
                          ...currentTrends.map((t) => Math.max(0, t.unitsProduced))
                        );
                        const barPct =
                          trend.unitsProduced > 0
                            ? Math.min(
                                100,
                                Math.max(6, Math.round((trend.unitsProduced / maxUnits) * 100))
                              )
                            : 0;
                        const barColor =
                          trendGranularity === 'year'
                            ? colors.accent.info
                            : trendGranularity === 'quarter'
                              ? '#8B5CF6'
                              : trendGranularity === 'month'
                                ? colors.accent.primary
                                : colors.accent.success;

                        return (
                          <Pressable
                            key={trend.key}
                            style={({ pressed }) => [
                              styles.trendRow,
                              pressed && styles.trendRowPressed,
                            ]}
                            onPress={() => handleOpenTrendProductsModal(trend)}
                          >
                            <View style={styles.trendDateCol}>
                              <Text style={styles.trendDate} numberOfLines={1}>
                                {trend.label}
                              </Text>
                              <Text style={styles.trendSubLabel} numberOfLines={1}>
                                {trend.subLabel}
                              </Text>
                            </View>
                            <View style={styles.trendBarsColumn}>
                              <View style={styles.trendBarContainer}>
                                {barPct > 0 && (
                                  <View
                                    style={[
                                      styles.trendBarFill,
                                      { width: `${barPct}%`, backgroundColor: barColor },
                                    ]}
                                  />
                                )}
                              </View>
                              {(trend.bagsProduced > 0 || trend.materialUsedQty > 0) && (
                                <Text style={styles.trendSubMeta} numberOfLines={1}>
                                  {trend.bagsProduced > 0
                                    ? `${formatNumber(trend.bagsProduced)} bags`
                                    : ''}
                                  {trend.bagsProduced > 0 && trend.materialUsedQty > 0
                                    ? ' • '
                                    : ''}
                                  {trend.materialUsedQty > 0
                                    ? `${formatNumber(trend.materialUsedQty)} mat`
                                    : ''}
                                </Text>
                              )}
                            </View>
                            <View style={styles.trendMeta}>
                              <Text style={styles.trendAmount}>
                                {formatNumber(trend.unitsProduced)} u
                              </Text>
                              <Text style={styles.trendOrdersCount}>
                                {formatCurrencyCompact(trend.estOutputValue)}
                              </Text>
                            </View>
                            <MaterialIcons
                              name="chevron-right"
                              size={16}
                              color={colors.text.muted}
                            />
                          </Pressable>
                        );
                      })}
                    </View>
                  )}
                </View>

                {/* Executive Highlights */}
                <View style={styles.sectionCard}>
                  <View style={styles.sectionHeader}>
                    <View style={styles.sectionTitleWrap}>
                      <MaterialIcons
                        name="stars"
                        size={18}
                        color={colors.accent.success}
                      />
                      <Text style={styles.sectionTitle}>Production Highlights</Text>
                    </View>
                  </View>
                  <View style={styles.highlightRow}>
                    <View style={styles.highlightBox}>
                      <Text style={styles.highlightLabel}>TOP PRODUCT</Text>
                      <Text style={styles.highlightVal} numberOfLines={1}>
                        {reportData.productSummaries[0]?.itemName || 'None'}
                      </Text>
                      <Text style={styles.highlightSub}>
                        {reportData.productSummaries[0]
                          ? `${formatNumber(reportData.productSummaries[0].netUnitsProduced)} units`
                          : '0 units'}
                      </Text>
                    </View>
                    <View style={styles.highlightBox}>
                      <Text style={styles.highlightLabel}>TOP WORKER</Text>
                      <Text style={styles.highlightVal} numberOfLines={1}>
                        {reportData.workerSummaries[0]?.workerName || 'None'}
                      </Text>
                      <Text style={styles.highlightSub}>
                        {reportData.workerSummaries[0]
                          ? `${formatNumber(reportData.workerSummaries[0].bagsProduced)} bags`
                          : '0 bags'}
                      </Text>
                    </View>
                  </View>
                  {reportData.materialSummaries[0] && (
                    <View style={[styles.highlightBox, { marginTop: spacing.sm }]}>
                      <Text style={styles.highlightLabel}>MOST CONSUMED MATERIAL</Text>
                      <View style={styles.listTitleRow}>
                        <Text style={styles.highlightVal} numberOfLines={1}>
                          {reportData.materialSummaries[0].materialName}
                        </Text>
                        <Text style={styles.highlightSub}>
                          {formatNumber(reportData.materialSummaries[0].qtyConsumed)}{' '}
                          {reportData.materialSummaries[0].unit} •{' '}
                          {formatCurrency(reportData.materialSummaries[0].totalCost)}
                        </Text>
                      </View>
                    </View>
                  )}
                </View>
              </View>
            )}

            {/* TAB 2: PRODUCTS */}
            {activeTab === 'products' && (
              <View style={styles.tabContent}>
                <View style={styles.sectionCard}>
                  <View style={styles.sectionHeader}>
                    <View style={styles.sectionTitleWrap}>
                      <MaterialIcons
                        name="inventory-2"
                        size={18}
                        color={colors.accent.primary}
                      />
                      <Text style={styles.sectionTitle}>
                        Product Production ({filteredProducts.length})
                      </Text>
                    </View>
                  </View>

                  {filteredProducts.length === 0 ? (
                    <View style={styles.emptyWrap}>
                      <MaterialIcons
                        name="inventory"
                        size={32}
                        color={colors.text.muted}
                      />
                      <Text style={styles.emptyText}>
                        No product production activity in this period.
                      </Text>
                    </View>
                  ) : (
                    filteredProducts.map((item, idx) => (
                      <Pressable
                        key={item.itemId}
                        style={({ pressed }) => [
                          styles.listItemCard,
                          pressed && styles.btnPressed,
                        ]}
                        onPress={() =>
                          router.push({
                            pathname: '/settings/items/details',
                            params: { id: item.itemId },
                          })
                        }
                      >
                        <View
                          style={[
                            styles.rankBadge,
                            { backgroundColor: `${colors.accent.success}15` },
                          ]}
                        >
                          <Text
                            style={[styles.rankText, { color: colors.accent.success }]}
                          >
                            #{idx + 1}
                          </Text>
                        </View>
                        <View style={styles.listItemMain}>
                          <View style={styles.listTitleRow}>
                            <Text style={styles.listItemTitle} numberOfLines={1}>
                              {item.itemName}
                            </Text>
                            <Text
                              style={[
                                styles.listItemAmount,
                                { color: colors.accent.success },
                              ]}
                            >
                              +{formatNumber(item.netUnitsProduced)} u
                            </Text>
                          </View>
                          <Text style={styles.listItemSub}>
                            {formatNumber(item.bagsEquivalent)} bags eq. ({item.unitsPerBag}{' '}
                            u/bag) • {item.entriesCount} logs • Val:{' '}
                            {formatCurrency(item.estOutputValue)}
                          </Text>
                          <View style={styles.listProgressRow}>
                            <View style={styles.smallProgressTrack}>
                              <View
                                style={[
                                  styles.smallProgressFill,
                                  {
                                    width: `${Math.min(100, item.sharePercent)}%`,
                                    backgroundColor: colors.accent.success,
                                  },
                                ]}
                              />
                            </View>
                            <Text style={styles.listShareText}>
                              {item.sharePercent.toFixed(1)}%
                            </Text>
                          </View>
                          <View style={styles.listBottomRow}>
                            <Text style={styles.metaMutedText}>
                              Stock: {formatNumber(item.currentStock)} u
                              {item.slotsCount > 1
                                ? ` (+Mfg: ${formatNumber(item.mfgSlotQty)})`
                                : ''}
                            </Text>
                            <Text
                              style={[
                                styles.dueText,
                                {
                                  color:
                                    item.netBalanceInPeriod >= 0
                                      ? colors.accent.primary
                                      : colors.accent.danger,
                                },
                              ]}
                            >
                              Sold: {formatNumber(item.unitsDispatched)} u (
                              {item.netBalanceInPeriod >= 0 ? '+' : ''}
                              {formatNumber(item.netBalanceInPeriod)})
                            </Text>
                          </View>
                        </View>
                      </Pressable>
                    ))
                  )}
                </View>
              </View>
            )}

            {/* TAB 3: WORKERS */}
            {activeTab === 'workers' && (
              <View style={styles.tabContent}>
                <View style={styles.sectionCard}>
                  <View style={styles.sectionHeader}>
                    <View style={styles.sectionTitleWrap}>
                      <MaterialIcons
                        name="engineering"
                        size={18}
                        color={colors.accent.primary}
                      />
                      <Text style={styles.sectionTitle}>
                        Worker Output Ranking ({filteredWorkers.length})
                      </Text>
                    </View>
                  </View>

                  {filteredWorkers.length === 0 ? (
                    <View style={styles.emptyWrap}>
                      <MaterialIcons
                        name="person-off"
                        size={32}
                        color={colors.text.muted}
                      />
                      <Text style={styles.emptyText}>
                        No worker production shifts found for this filter.
                      </Text>
                    </View>
                  ) : (
                    filteredWorkers.map((w, idx) => (
                      <Pressable
                        key={w.workerId}
                        style={({ pressed }) => [
                          styles.listItemCard,
                          pressed && styles.btnPressed,
                        ]}
                        onPress={() =>
                          router.push({
                            pathname: '/settings/workers/details',
                            params: { id: w.workerId },
                          })
                        }
                      >
                        <View style={styles.rankBadge}>
                          <Text style={styles.rankText}>#{idx + 1}</Text>
                        </View>
                        <View style={styles.listItemMain}>
                          <View style={styles.listTitleRow}>
                            <Text style={styles.listItemTitle} numberOfLines={1}>
                              {w.workerName}
                            </Text>
                            <Text
                              style={[
                                styles.listItemAmount,
                                { color: colors.accent.primary },
                              ]}
                            >
                              {formatNumber(w.bagsProduced)} bags
                            </Text>
                          </View>
                          <Text style={styles.listItemSub}>
                            {w.role} • {w.shiftCount} shifts (P:{w.presentCount}
                            {w.halfDayCount > 0 ? ` H:${w.halfDayCount}` : ''}
                            {w.autoShiftCount > 0 ? ` Auto:${w.autoShiftCount}` : ''}) •
                            Est. {formatNumber(w.estUnitsProduced)} u
                          </Text>
                          <View style={styles.listProgressRow}>
                            <View style={styles.smallProgressTrack}>
                              <View
                                style={[
                                  styles.smallProgressFill,
                                  {
                                    width: `${Math.min(100, w.sharePercent)}%`,
                                    backgroundColor: colors.accent.primary,
                                  },
                                ]}
                              />
                            </View>
                            <Text style={styles.listShareText}>
                              {w.sharePercent.toFixed(1)}%
                            </Text>
                          </View>
                          <View style={styles.listBottomRow}>
                            <Text style={styles.metaMutedText}>
                              Avg: {w.avgBagsPerShift} bags/shift
                              {w.overtimeHours > 0 ? ` • ${w.overtimeHours}h OT` : ''}
                            </Text>
                            <Text
                              style={[styles.paidText, { color: colors.accent.warning }]}
                            >
                              Wages: {formatCurrency(w.totalWages)}
                              {w.bagsProduced > 0
                                ? ` (${formatCurrency(w.costPerBag)}/bag)`
                                : ''}
                            </Text>
                          </View>
                        </View>
                      </Pressable>
                    ))
                  )}
                </View>
              </View>
            )}

            {/* TAB 4: MATERIALS & WASTAGE */}
            {activeTab === 'materials' && (
              <View style={styles.tabContent}>
                <View style={styles.sectionCard}>
                  <View style={styles.sectionHeader}>
                    <View style={styles.sectionTitleWrap}>
                      <MaterialIcons
                        name="layers"
                        size={18}
                        color={colors.accent.warning}
                      />
                      <Text style={styles.sectionTitle}>
                        Raw Material Consumption ({filteredMaterials.length})
                      </Text>
                    </View>
                    <Pressable
                      style={styles.timelineSummaryHeaderBtn}
                      onPress={() => router.push('/raw-material-stock')}
                    >
                      <MaterialIcons
                        name="open-in-new"
                        size={13}
                        color={colors.accent.primary}
                      />
                      <Text style={styles.timelineSummaryHeaderBtnText}>Stock</Text>
                    </Pressable>
                  </View>

                  {filteredMaterials.length === 0 ? (
                    <View style={styles.emptyWrap}>
                      <MaterialIcons
                        name="layers-clear"
                        size={32}
                        color={colors.text.muted}
                      />
                      <Text style={styles.emptyText}>
                        No raw material consumption recorded in this period.
                      </Text>
                    </View>
                  ) : (
                    filteredMaterials.map((m, idx) => {
                      const badgeBg =
                        m.stockStatus === 'out'
                          ? '#FEE2E2'
                          : m.stockStatus === 'low'
                            ? '#FEF3C7'
                            : '#DCFCE7';
                      const badgeColor =
                        m.stockStatus === 'out'
                          ? '#991B1B'
                          : m.stockStatus === 'low'
                            ? '#92400E'
                            : '#166534';
                      const badgeText =
                        m.stockStatus === 'out'
                          ? 'OUT OF STOCK'
                          : m.stockStatus === 'low'
                            ? 'LOW STOCK'
                            : 'HEALTHY';

                      return (
                        <View key={m.materialId} style={styles.listItemCard}>
                          <View
                            style={[
                              styles.rankBadge,
                              { backgroundColor: `${colors.accent.warning}18` },
                            ]}
                          >
                            <Text
                              style={[styles.rankText, { color: colors.accent.warning }]}
                            >
                              #{idx + 1}
                            </Text>
                          </View>
                          <View style={styles.listItemMain}>
                            <View style={styles.listTitleRow}>
                              <Text style={styles.listItemTitle} numberOfLines={1}>
                                {m.materialName}
                              </Text>
                              <Text style={styles.listItemAmount}>
                                {formatNumber(m.qtyConsumed)} {m.unit}
                              </Text>
                            </View>
                            <Text style={styles.listItemSub}>
                              Auto: {formatNumber(m.autoDeductedQty)} • Manual:{' '}
                              {formatNumber(m.manualUsedQty)} • Cost:{' '}
                              {formatCurrency(m.totalCost)}
                            </Text>
                            <View style={styles.listProgressRow}>
                              <View style={styles.smallProgressTrack}>
                                <View
                                  style={[
                                    styles.smallProgressFill,
                                    {
                                      width: `${Math.min(100, m.sharePercent)}%`,
                                      backgroundColor: colors.accent.warning,
                                    },
                                  ]}
                                />
                              </View>
                              <Text style={styles.listShareText}>
                                {m.sharePercent.toFixed(1)}%
                              </Text>
                            </View>
                            <View style={styles.listBottomRow}>
                              <Text style={styles.metaMutedText}>
                                Remaining: {formatNumber(m.currentStock)} {m.unit}
                              </Text>
                              <View style={[styles.statusTag, { backgroundColor: badgeBg }]}>
                                <Text style={[styles.statusTagText, { color: badgeColor }]}>
                                  {badgeText}
                                </Text>
                              </View>
                            </View>
                          </View>
                        </View>
                      );
                    })
                  )}
                </View>

                {config.includeWastageInReports && (
                  <View style={styles.sectionCard}>
                    <View style={styles.sectionHeader}>
                      <View style={styles.sectionTitleWrap}>
                        <MaterialIcons
                          name="recycling"
                          size={18}
                          color={colors.accent.success}
                        />
                        <Text style={styles.sectionTitle}>
                          Wastage & Scrap Recovery ({filteredWastage.length})
                        </Text>
                      </View>
                    </View>

                    {filteredWastage.length === 0 ? (
                      <View style={styles.emptyWrap}>
                        <MaterialIcons
                          name="delete-sweep"
                          size={30}
                          color={colors.text.muted}
                        />
                        <Text style={styles.emptyText}>
                          No wastage-tracked items found.
                        </Text>
                      </View>
                    ) : (
                      filteredWastage.map((w) => (
                        <View key={w.itemId} style={styles.orderCard}>
                          <View style={styles.orderCardHeader}>
                            <View style={{ flex: 1 }}>
                              <Text style={styles.orderCustomer}>{w.itemName}</Text>
                              <Text style={styles.orderDate}>
                                Current Stock: {formatNumber(w.currentStock)} {w.unit} •
                                Rate: {formatCurrency(w.sellingRate)}/{w.unit}
                              </Text>
                            </View>
                            <View
                              style={[
                                styles.statusTag,
                                { backgroundColor: `${colors.accent.warning}20` },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.statusTagText,
                                  { color: colors.accent.warning },
                                ]}
                              >
                                +{formatNumber(w.netUnitsGenerated)} NET
                              </Text>
                            </View>
                          </View>
                          <View style={styles.orderFooterRow}>
                            <Text style={styles.metaMutedText}>
                              Generated: +{formatNumber(w.unitsAdded)} • Adjusted: -
                              {formatNumber(w.unitsSoldOrOut)}
                            </Text>
                            <Text
                              style={[
                                styles.orderTotalVal,
                                { color: colors.accent.success, fontSize: 13 },
                              ]}
                            >
                              {formatCurrency(w.estRecoveryValue)}
                            </Text>
                          </View>
                        </View>
                      ))
                    )}
                  </View>
                )}
              </View>
            )}

            {/* TAB 5: UNIFIED PRODUCTION LOGS */}
            {activeTab === 'logs' && (
              <View style={styles.tabContent}>
                <View style={styles.statusPillsRow}>
                  {SOURCE_FILTERS.map((sf) => {
                    const active = sourceFilter === sf.id;
                    return (
                      <Pressable
                        key={sf.id}
                        style={[styles.statusPill, active && styles.statusPillActive]}
                        onPress={() => setSourceFilter(sf.id)}
                      >
                        <Text
                          style={[
                            styles.statusPillText,
                            active && styles.statusPillTextActive,
                          ]}
                        >
                          {sf.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <View style={styles.sectionCard}>
                  <View style={styles.sectionHeader}>
                    <View style={styles.sectionTitleWrap}>
                      <MaterialIcons
                        name="receipt-long"
                        size={18}
                        color={colors.accent.primary}
                      />
                      <Text style={styles.sectionTitle}>
                        Production Activity Logs ({reportData.unifiedLogs.length})
                      </Text>
                    </View>
                  </View>

                  {displayedLogs.length === 0 ? (
                    <View style={styles.emptyWrap}>
                      <MaterialIcons
                        name="history"
                        size={32}
                        color={colors.text.muted}
                      />
                      <Text style={styles.emptyText}>
                        No matching production logs found.
                      </Text>
                    </View>
                  ) : (
                    <>
                      {displayedLogs.map((log) => {
                        const badgeColor =
                          log.sourceCategory === 'stock_output'
                            ? log.isRollback
                              ? colors.accent.danger
                              : colors.accent.success
                            : log.sourceCategory === 'worker_shifts'
                              ? colors.accent.primary
                              : log.sourceCategory === 'material_used'
                                ? colors.accent.warning
                                : colors.accent.info;

                        const categoryLabel =
                          log.sourceCategory === 'stock_output'
                            ? log.isRollback
                              ? 'ROLLBACK'
                              : 'OUTPUT'
                            : log.sourceCategory === 'worker_shifts'
                              ? 'SHIFT'
                              : log.sourceCategory === 'material_used'
                                ? 'MATERIAL'
                                : 'WASTAGE';

                        return (
                          <Pressable
                            key={log.id}
                            style={({ pressed }) => [
                              styles.orderCard,
                              pressed && styles.btnPressed,
                            ]}
                            onPress={() => setSelectedLog(log)}
                          >
                            <View style={styles.orderCardHeader}>
                              <View style={{ flex: 1, marginRight: 8 }}>
                                <Text style={styles.orderCustomer} numberOfLines={1}>
                                  {log.title}
                                </Text>
                                <Text style={styles.orderDate}>
                                  {formatDate(log.date)} •{' '}
                                  {log.date.toLocaleTimeString([], {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </Text>
                              </View>
                              <View
                                style={[
                                  styles.statusTag,
                                  { backgroundColor: `${badgeColor}18` },
                                ]}
                              >
                                <Text
                                  style={[styles.statusTagText, { color: badgeColor }]}
                                >
                                  {categoryLabel}
                                </Text>
                              </View>
                            </View>

                            <Text style={styles.orderItemsSummary} numberOfLines={2}>
                              {log.subtitle}
                            </Text>

                            <View style={styles.orderFooterRow}>
                              <Text
                                style={[
                                  styles.orderTotalVal,
                                  {
                                    color: log.isPositive
                                      ? colors.accent.success
                                      : colors.accent.danger,
                                    fontSize: 13,
                                  },
                                ]}
                              >
                                {log.quantity > 0 ? '+' : ''}
                                {formatNumber(log.quantity)} {log.unit}
                              </Text>
                              <Text style={styles.metaMutedText}>
                                {log.amount > 0 ? formatCurrency(log.amount) : 'Tap details'}
                              </Text>
                            </View>
                          </Pressable>
                        );
                      })}

                      {reportData.unifiedLogs.length > logsDisplayLimit && (
                        <Pressable
                          style={styles.loadMoreBtn}
                          onPress={() => setLogsDisplayLimit((prev) => prev + 60)}
                        >
                          <Text style={styles.loadMoreBtnText}>
                            Show More ({reportData.unifiedLogs.length - logsDisplayLimit}{' '}
                            remaining)
                          </Text>
                        </Pressable>
                      )}
                    </>
                  )}
                </View>
              </View>
            )}
          </ScrollView>
        )}

        {/* Custom Date Range Modal */}
        <Modal
          visible={customModalVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setCustomModalVisible(false)}
        >
          <KeyboardAvoidingView
            behavior={kavBehavior}
            style={[styles.modalBg, { paddingTop: Math.max(insets.top, 16) }]}
          >
            <View style={styles.modalContent}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>Custom Date Range</Text>
                <Pressable onPress={() => setCustomModalVisible(false)}>
                  <MaterialIcons name="close" size={20} color={colors.text.muted} />
                </Pressable>
              </View>
              <ScrollView
                style={{ flexShrink: 1 }}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
              >
                <Text style={styles.inputLabel}>Start Date (YYYY-MM-DD)</Text>
                <View style={styles.dateInputRow}>
                  <TextInput
                    style={[styles.modalInput, { flex: 1, marginBottom: 0 }]}
                    placeholder="2026-02-01"
                    placeholderTextColor={colors.text.muted}
                    value={customStartInput}
                    onChangeText={setCustomStartInput}
                  />
                  <Pressable
                    style={styles.calendarIconBtn}
                    onPress={() => setCalendarTarget('start')}
                  >
                    <MaterialIcons
                      name="calendar-today"
                      size={18}
                      color={colors.accent.primary}
                    />
                  </Pressable>
                </View>

                <Text style={[styles.inputLabel, { marginTop: 10 }]}>
                  End Date (YYYY-MM-DD)
                </Text>
                <View style={styles.dateInputRow}>
                  <TextInput
                    style={[styles.modalInput, { flex: 1, marginBottom: 0 }]}
                    placeholder="2026-02-28"
                    placeholderTextColor={colors.text.muted}
                    value={customEndInput}
                    onChangeText={setCustomEndInput}
                  />
                  <Pressable
                    style={styles.calendarIconBtn}
                    onPress={() => setCalendarTarget('end')}
                  >
                    <MaterialIcons
                      name="calendar-today"
                      size={18}
                      color={colors.accent.primary}
                    />
                  </Pressable>
                </View>

                <Text style={[styles.inputLabel, { marginTop: 12 }]}>
                  Quick Date Presets
                </Text>
                <View style={styles.presetButtonsRow}>
                  {[7, 30, 90].map((days) => (
                    <Pressable
                      key={days}
                      style={styles.presetBtn}
                      onPress={() => {
                        const end = new Date();
                        const start = new Date();
                        start.setDate(start.getDate() - days);
                        setCustomStartInput(formatDateInputIso(start));
                        setCustomEndInput(formatDateInputIso(end));
                      }}
                    >
                      <Text style={styles.presetBtnText}>Last {days}d</Text>
                    </Pressable>
                  ))}
                </View>

                <Pressable style={styles.modalPrimaryBtn} onPress={handleApplyCustomDates}>
                  <Text style={styles.modalPrimaryBtnText}>Apply Filter</Text>
                </Pressable>
              </ScrollView>
            </View>
          </KeyboardAvoidingView>
        </Modal>

        {/* Calendar Picker Modal */}
        <EasyCalendarModal
          visible={calendarTarget !== null}
          date={
            calendarTarget === 'start' && customStartInput
              ? new Date(customStartInput)
              : calendarTarget === 'end' && customEndInput
                ? new Date(customEndInput)
                : new Date()
          }
          title={
            calendarTarget === 'start' ? 'Select Start Date' : 'Select End Date'
          }
          onClose={() => setCalendarTarget(null)}
          onSelectDate={(d) => {
            const iso = formatDateInputIso(d);
            if (calendarTarget === 'start') {
              setCustomStartInput(iso);
            } else if (calendarTarget === 'end') {
              setCustomEndInput(iso);
            }
            setCalendarTarget(null);
          }}
        />

        {/* Set Production Target Modal */}
        <Modal
          visible={targetModalVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setTargetModalVisible(false)}
        >
          <KeyboardAvoidingView
            behavior={kavBehavior}
            style={[styles.modalBg, { paddingTop: Math.max(insets.top, 16) }]}
          >
            <View style={styles.modalContent}>
              <View style={styles.modalHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <MaterialIcons
                    name="track-changes"
                    size={22}
                    color={colors.accent.primary}
                  />
                  <Text style={styles.modalTitle}>Set Production Target</Text>
                </View>
                <Pressable onPress={() => setTargetModalVisible(false)}>
                  <MaterialIcons name="close" size={20} color={colors.text.muted} />
                </Pressable>
              </View>
              <ScrollView
                style={{ flexShrink: 1 }}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
              >
                <Text style={styles.modalDesc}>
                  Set your baseline monthly unit production goal. Daily run rates, pacing
                  status, and period targets scale automatically.
                </Text>

                <Text style={styles.inputLabel}>Monthly Unit Target</Text>
                <TextInput
                  style={styles.modalInput}
                  keyboardType="numeric"
                  placeholder="50000"
                  placeholderTextColor={colors.text.muted}
                  value={targetInput}
                  onChangeText={setTargetInput}
                />

                {parseFloat(targetInput) > 0 && !isNaN(parseFloat(targetInput)) && (
                  <View style={styles.targetPreviewBadge}>
                    <MaterialIcons
                      name="check-circle"
                      size={14}
                      color={colors.accent.success}
                    />
                    <Text style={styles.targetPreviewText}>
                      Monthly Goal:{' '}
                      <Text style={{ fontWeight: '800' }}>
                        {formatNumber(parseFloat(targetInput))} units
                      </Text>
                    </Text>
                  </View>
                )}

                <Text style={[styles.inputLabel, { marginTop: 12 }]}>Quick Presets</Text>
                <View style={styles.presetButtonsRow}>
                  {TARGET_PRESETS.map((preset) => {
                    const active = targetInput === preset.val;
                    return (
                      <Pressable
                        key={preset.val}
                        style={[styles.presetBtn, active && styles.presetBtnActive]}
                        onPress={() => setTargetInput(preset.val)}
                      >
                        <Text
                          style={[
                            styles.presetBtnText,
                            active && styles.presetBtnTextActive,
                          ]}
                        >
                          {preset.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <Pressable style={styles.modalPrimaryBtn} onPress={handleSaveTarget}>
                  <MaterialIcons
                    name="flag"
                    size={16}
                    color="#FFFFFF"
                    style={{ marginRight: 6 }}
                  />
                  <Text style={styles.modalPrimaryBtnText}>Save Target Goal</Text>
                </Pressable>
              </ScrollView>
            </View>
          </KeyboardAvoidingView>
        </Modal>

        {/* Report Preferences Modal */}
        <Modal
          visible={settingsModalVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setSettingsModalVisible(false)}
        >
          <KeyboardAvoidingView
            behavior={kavBehavior}
            style={[styles.modalBg, { paddingTop: Math.max(insets.top, 16) }]}
          >
            <View style={styles.modalContent}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>Report Preferences</Text>
                <Pressable onPress={() => setSettingsModalVisible(false)}>
                  <MaterialIcons name="close" size={20} color={colors.text.muted} />
                </Pressable>
              </View>
              <ScrollView
                style={{ flexShrink: 1 }}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
              >
                <Text style={styles.inputLabel}>Default Timeframe</Text>
                <View style={styles.presetButtonsRow}>
                  {(['today', 'this_week', 'this_month', 'this_year', 'all_time'] as ReportPeriod[]).map(
                    (p) => {
                      const active = config.defaultPeriod === p;
                      const label =
                        PERIOD_OPTIONS.find((opt) => opt.id === p)?.label || p;
                      return (
                        <Pressable
                          key={p}
                          style={[styles.presetBtn, active && styles.presetBtnActive]}
                          onPress={() =>
                            setConfig((prev) => ({ ...prev, defaultPeriod: p }))
                          }
                        >
                          <Text
                            style={[
                              styles.presetBtnText,
                              active && styles.presetBtnTextActive,
                            ]}
                          >
                            {label}
                          </Text>
                        </Pressable>
                      );
                    }
                  )}
                </View>

                <View style={styles.switchRow}>
                  <View style={{ flex: 1, marginRight: 10 }}>
                    <Text style={styles.switchTitle}>Include Wastage & Scrap</Text>
                    <Text style={styles.switchSub}>
                      Show wastage recovery metrics in dashboard & PDF/CSV exports
                    </Text>
                  </View>
                  <Switch
                    value={config.includeWastageInReports}
                    onValueChange={(val) =>
                      setConfig((prev) => ({ ...prev, includeWastageInReports: val }))
                    }
                    trackColor={{
                      false: colors.border.medium,
                      true: colors.accent.success,
                    }}
                  />
                </View>

                <View style={styles.switchRow}>
                  <View style={{ flex: 1, marginRight: 10 }}>
                    <Text style={styles.switchTitle}>
                      Include Time-Based Wages in Cost
                    </Text>
                    <Text style={styles.switchSub}>
                      Count daily-wage & OT shifts alongside piece-rate production wages
                    </Text>
                  </View>
                  <Switch
                    value={config.includeTimeBasedLaborInCost}
                    onValueChange={(val) =>
                      setConfig((prev) => ({
                        ...prev,
                        includeTimeBasedLaborInCost: val,
                      }))
                    }
                    trackColor={{
                      false: colors.border.medium,
                      true: colors.accent.primary,
                    }}
                  />
                </View>

                <Text style={styles.inputLabel}>Custom Footer Note on PDF</Text>
                <TextInput
                  style={[styles.modalInput, { height: 64, textAlignVertical: 'top' }]}
                  multiline
                  placeholder="Production footer note..."
                  placeholderTextColor={colors.text.muted}
                  value={config.customFooterNote}
                  onChangeText={(t) =>
                    setConfig((prev) => ({ ...prev, customFooterNote: t }))
                  }
                />

                <Pressable
                  style={styles.modalPrimaryBtn}
                  onPress={async () => {
                    await saveProductionReportConfig(config);
                    setSettingsModalVisible(false);
                    Alert.alert(
                      'Preferences Saved',
                      'Production report settings updated successfully.'
                    );
                  }}
                >
                  <Text style={styles.modalPrimaryBtnText}>Save Preferences</Text>
                </Pressable>
              </ScrollView>
            </View>
          </KeyboardAvoidingView>
        </Modal>

        {/* Timeline Period Products Breakdown Modal */}
        <Modal
          visible={productsModalVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setProductsModalVisible(false)}
        >
          <KeyboardAvoidingView
            behavior={kavBehavior}
            style={[styles.modalBg, { paddingTop: Math.max(insets.top, 16) }]}
          >
            <View style={[styles.modalContent, styles.productSummaryModalContent]}>
              <View style={styles.modalHeader}>
                <View style={{ flex: 1, marginRight: spacing.sm }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <MaterialIcons
                      name="precision-manufacturing"
                      size={20}
                      color={colors.accent.success}
                    />
                    <Text style={styles.modalTitle} numberOfLines={1}>
                      Production Breakdown
                    </Text>
                  </View>
                  <Text style={styles.modalSubTitle} numberOfLines={1}>
                    {productsModalMode === 'trend' && selectedTrendPoint
                      ? `${selectedTrendPoint.label} (${selectedTrendPoint.subLabel}) • ${selectedTrendPoint.entriesCount} logs`
                      : `${reportData.formattedDateRange} • All Products`}
                  </Text>
                </View>
                <Pressable onPress={() => setProductsModalVisible(false)} hitSlop={8}>
                  <MaterialIcons name="close" size={22} color={colors.text.muted} />
                </Pressable>
              </View>

              {selectedTrendPoint && (
                <View style={styles.modalSegmentContainer}>
                  <Pressable
                    style={[
                      styles.modalSegmentBtn,
                      productsModalMode === 'trend' && styles.modalSegmentBtnActive,
                    ]}
                    onPress={() => setProductsModalMode('trend')}
                  >
                    <Text
                      style={[
                        styles.modalSegmentText,
                        productsModalMode === 'trend' && styles.modalSegmentTextActive,
                      ]}
                      numberOfLines={1}
                    >
                      {selectedTrendPoint.label}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[
                      styles.modalSegmentBtn,
                      productsModalMode === 'all' && styles.modalSegmentBtnActive,
                    ]}
                    onPress={() => setProductsModalMode('all')}
                  >
                    <Text
                      style={[
                        styles.modalSegmentText,
                        productsModalMode === 'all' && styles.modalSegmentTextActive,
                      ]}
                      numberOfLines={1}
                    >
                      Full Period Total
                    </Text>
                  </Pressable>
                </View>
              )}

              <View style={styles.modalKpiCardsRow}>
                <View
                  style={[
                    styles.modalKpiCard,
                    { borderColor: `${colors.accent.success}30` },
                  ]}
                >
                  <Text style={styles.modalKpiLabel}>UNITS PRODUCED</Text>
                  <Text style={[styles.modalKpiValue, { color: colors.accent.success }]}>
                    {formatNumber(modalTotals.units)}
                  </Text>
                  <Text style={styles.modalKpiSub}>
                    {modalTotals.count}{' '}
                    {modalTotals.count === 1 ? 'product' : 'products'}
                  </Text>
                </View>
                <View
                  style={[
                    styles.modalKpiCard,
                    { borderColor: `${colors.accent.primary}30` },
                  ]}
                >
                  <Text style={styles.modalKpiLabel}>EST. VALUE</Text>
                  <Text style={[styles.modalKpiValue, { color: colors.accent.primary }]}>
                    {formatCurrency(modalTotals.value)}
                  </Text>
                  <Text style={styles.modalKpiSub}>output valuation</Text>
                </View>
              </View>

              <View style={styles.modalFilterRow}>
                <View style={styles.modalSearchBox}>
                  <MaterialIcons name="search" size={16} color={colors.text.muted} />
                  <TextInput
                    style={styles.modalSearchInput}
                    placeholder="Filter product..."
                    placeholderTextColor={colors.text.muted}
                    value={modalSearch}
                    onChangeText={setModalSearch}
                  />
                </View>
                <View style={styles.modalSortGroup}>
                  {(['units', 'value', 'name'] as const).map((key) => {
                    const active = modalSortBy === key;
                    return (
                      <Pressable
                        key={key}
                        style={[
                          styles.modalSortBtn,
                          active && styles.modalSortBtnActive,
                        ]}
                        onPress={() => setModalSortBy(key)}
                      >
                        <Text
                          style={[
                            styles.modalSortBtnText,
                            active && styles.modalSortBtnTextActive,
                          ]}
                        >
                          {key === 'units' ? 'Units' : key === 'value' ? '₹' : 'A-Z'}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              <ScrollView
                style={styles.modalProductScroll}
                nestedScrollEnabled
                showsVerticalScrollIndicator
              >
                {displayedModalProducts.length === 0 ? (
                  <View style={styles.emptyWrap}>
                    <MaterialIcons
                      name="inventory"
                      size={30}
                      color={colors.text.muted}
                    />
                    <Text style={styles.emptyText}>No matching products found.</Text>
                  </View>
                ) : (
                  displayedModalProducts.map((item, idx) => (
                    <View key={item.itemId} style={styles.modalProductCard}>
                      <View style={styles.modalRankBadge}>
                        <Text style={styles.modalRankText}>#{idx + 1}</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <View style={styles.listTitleRow}>
                          <Text style={styles.modalProductName} numberOfLines={1}>
                            {item.itemName}
                          </Text>
                          <Text style={styles.modalProductAmount}>
                            {formatNumber(item.netUnits)} u
                          </Text>
                        </View>
                        <Text style={styles.modalProductSub}>
                          {formatNumber(item.bagsEquivalent)} bags eq. •{' '}
                          {item.entriesCount} logs • {formatCurrency(item.estValue)}
                        </Text>
                        <View style={styles.listProgressRow}>
                          <View style={styles.smallProgressTrack}>
                            <View
                              style={[
                                styles.smallProgressFill,
                                {
                                  width: `${Math.max(4, Math.min(100, item.sharePercent))}%`,
                                  backgroundColor: colors.accent.success,
                                },
                              ]}
                            />
                          </View>
                          <Text style={styles.listShareText}>
                            {item.sharePercent.toFixed(1)}%
                          </Text>
                        </View>
                      </View>
                    </View>
                  ))
                )}
              </ScrollView>

              <View style={styles.modalFooterRow}>
                <Pressable
                  style={styles.modalSecondaryActionBtn}
                  onPress={() => {
                    setProductsModalVisible(false);
                    setActiveTab('products');
                  }}
                >
                  <MaterialIcons
                    name="open-in-new"
                    size={16}
                    color={colors.accent.primary}
                  />
                  <Text style={styles.modalSecondaryActionBtnText}>Products Tab</Text>
                </Pressable>
                <Pressable
                  style={styles.modalPrimaryActionBtn}
                  onPress={() => setProductsModalVisible(false)}
                >
                  <Text style={styles.modalPrimaryActionBtnText}>Done</Text>
                </Pressable>
              </View>
            </View>
          </KeyboardAvoidingView>
        </Modal>

        {/* Log Detail Modal */}
        <Modal
          visible={!!selectedLog}
          transparent
          animationType="fade"
          onRequestClose={() => setSelectedLog(null)}
        >
          <KeyboardAvoidingView
            behavior={kavBehavior}
            style={[styles.modalBg, { paddingTop: Math.max(insets.top, 16) }]}
          >
            <View style={styles.modalContent}>
              {selectedLog && (
                <ScrollView showsVerticalScrollIndicator={false}>
                  <View style={styles.modalHeader}>
                    <View style={{ flex: 1, marginRight: 8 }}>
                      <Text style={styles.modalTitle}>{selectedLog.title}</Text>
                      <Text style={styles.orderDate}>
                        {formatDate(selectedLog.date)} •{' '}
                        {selectedLog.date.toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </Text>
                    </View>
                    <Pressable onPress={() => setSelectedLog(null)}>
                      <MaterialIcons name="close" size={22} color={colors.text.muted} />
                    </Pressable>
                  </View>

                  <View style={styles.drillSection}>
                    <Text style={styles.drillLabel}>Summary</Text>
                    <Text style={styles.drillVal}>{selectedLog.subtitle}</Text>
                  </View>

                  <View style={styles.drillSection}>
                    <Text style={styles.drillLabel}>Quantity & Valuation</Text>
                    <View style={styles.drillItemRow}>
                      <Text style={styles.drillSub}>Quantity Change</Text>
                      <Text
                        style={[
                          styles.drillItemPrice,
                          {
                            color: selectedLog.isPositive
                              ? colors.accent.success
                              : colors.accent.danger,
                          },
                        ]}
                      >
                        {selectedLog.quantity > 0 ? '+' : ''}
                        {formatNumber(selectedLog.quantity)} {selectedLog.unit}
                      </Text>
                    </View>
                    {selectedLog.amount > 0 && (
                      <View style={styles.drillItemRow}>
                        <Text style={styles.drillSub}>Associated Value / Cost</Text>
                        <Text style={styles.drillItemPrice}>
                          {formatCurrency(selectedLog.amount)}
                        </Text>
                      </View>
                    )}
                    {selectedLog.createdBy ? (
                      <View style={styles.drillItemRow}>
                        <Text style={styles.drillSub}>Recorded By</Text>
                        <Text style={styles.drillItemPrice}>
                          {selectedLog.createdBy}
                        </Text>
                      </View>
                    ) : null}
                  </View>

                  {selectedLog.notes ? (
                    <View style={styles.drillSection}>
                      <Text style={styles.drillLabel}>Notes</Text>
                      <Text style={styles.drillSub}>{selectedLog.notes}</Text>
                    </View>
                  ) : null}

                  <Pressable
                    style={styles.modalPrimaryBtn}
                    onPress={() => setSelectedLog(null)}
                  >
                    <Text style={styles.modalPrimaryBtnText}>Close</Text>
                  </Pressable>
                </ScrollView>
              )}
            </View>
          </KeyboardAvoidingView>
        </Modal>
      </View>
    </ProtectedRoute>
  );
}

const getStyles = (theme: any) => {
  const { colors, spacing, radius, shadows } = theme;
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: colors.bg.primary,
    },
    topHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: spacing.md,
      paddingTop: spacing.md,
      paddingBottom: spacing.sm,
      backgroundColor: colors.bg.card,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
      ...shadows.subtle,
    },
    headerLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      flex: 1,
      minWidth: 0,
    },
    headerTitleWrap: {
      marginLeft: 4,
      flex: 1,
      minWidth: 0,
    },
    headerTitle: {
      fontSize: 18,
      fontWeight: '800',
      color: colors.text.primary,
      letterSpacing: -0.3,
    },
    headerSubtitle: {
      fontSize: 11,
      fontWeight: '600',
      color: colors.text.muted,
      marginTop: 1,
    },
    headerSettingsBtn: {
      width: 38,
      height: 38,
      borderRadius: 19,
      backgroundColor: colors.bg.elevated,
      justifyContent: 'center',
      alignItems: 'center',
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    btnPressed: {
      opacity: 0.72,
      transform: [{ scale: 0.98 }],
    },
    loadingWrap: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      gap: 10,
    },
    loadingText: {
      color: colors.text.secondary,
      fontSize: 14,
      fontWeight: '600',
    },
    container: {
      flex: 1,
    },
    scrollContent: {
      padding: spacing.md,
    },

    // Action Toolbar
    actionToolbarContainer: {
      marginBottom: spacing.md,
    },
    actionToolbarScroll: {
      flexDirection: 'row',
      gap: 8,
      paddingHorizontal: 2,
      paddingVertical: 2,
    },
    actionToolbarCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingVertical: 8,
      paddingHorizontal: 12,
      borderRadius: radius.md,
      backgroundColor: colors.bg.card,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      ...shadows.subtle,
    },
    actionPdfCard: {
      borderColor: `${colors.accent.primary}45`,
      backgroundColor: colors.bg.card,
    },
    actionCsvCard: {
      borderColor: `${colors.accent.success}45`,
      backgroundColor: colors.bg.card,
    },
    actionWaCard: {
      borderColor: '#25D36650',
      backgroundColor: colors.bg.card,
    },
    actionIconCircle: {
      width: 30,
      height: 30,
      borderRadius: 15,
      justifyContent: 'center',
      alignItems: 'center',
    },
    actionToolbarTitle: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.text.primary,
    },
    actionToolbarSub: {
      fontSize: 9,
      fontWeight: '500',
      color: colors.text.muted,
      marginTop: 1,
    },

    // Period Chips
    periodContainer: {
      marginBottom: spacing.md,
    },
    periodScroll: {
      gap: 6,
      paddingHorizontal: 2,
    },
    periodChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingVertical: 7,
      paddingHorizontal: 12,
      borderRadius: 20,
      backgroundColor: colors.bg.card,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    periodChipActive: {
      backgroundColor: colors.accent.primary,
      borderColor: colors.accent.primary,
    },
    periodChipText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.text.secondary,
    },
    periodChipTextActive: {
      color: '#FFFFFF',
      fontWeight: '700',
    },

    // Search Bar
    filterSection: {
      marginBottom: spacing.md,
      gap: spacing.sm,
    },
    searchBar: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.bg.card,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: radius.md,
      paddingHorizontal: spacing.sm,
      height: 38,
      gap: spacing.xs,
    },
    searchInput: {
      flex: 1,
      fontSize: 13,
      color: colors.text.primary,
      paddingVertical: 0,
    },

    // Tabs
    tabNavContainer: {
      marginBottom: spacing.md,
    },
    tabNavScroll: {
      flexDirection: 'row',
      gap: 6,
      backgroundColor: colors.bg.card,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      padding: 4,
    },
    tabNavItem: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 8,
      paddingHorizontal: 13,
      borderRadius: radius.sm,
      gap: 5,
    },
    tabNavItemActive: {
      backgroundColor: `${colors.accent.primary}15`,
    },
    tabNavText: {
      fontSize: 11,
      fontWeight: '600',
      color: colors.text.secondary,
    },
    tabNavTextActive: {
      color: colors.accent.primary,
      fontWeight: '800',
    },
    tabContent: {
      gap: spacing.md,
    },

    // Target Card
    targetCard: {
      backgroundColor: colors.bg.card,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      padding: spacing.md,
      ...shadows.card,
    },
    targetHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 12,
      gap: 8,
    },
    targetHeaderLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      flex: 1,
      minWidth: 0,
    },
    targetHeaderRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    targetIconWrap: {
      width: 36,
      height: 36,
      borderRadius: 10,
      justifyContent: 'center',
      alignItems: 'center',
    },
    targetTitle: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.text.primary,
    },
    targetSub: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.text.secondary,
      marginTop: 1,
    },
    targetAchievedBadge: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: radius.sm,
    },
    targetAchievedText: {
      fontSize: 11,
      fontWeight: '800',
    },
    editTargetBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingVertical: 5,
      paddingHorizontal: 8,
      borderRadius: radius.sm,
      backgroundColor: `${colors.accent.primary}12`,
      borderWidth: 1,
      borderColor: `${colors.accent.primary}25`,
    },
    editTargetText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.accent.primary,
    },
    progressBarWrapper: {
      marginBottom: 10,
    },
    progressBarTrack: {
      height: 10,
      borderRadius: 5,
      backgroundColor: colors.bg.elevated,
      overflow: 'hidden',
      position: 'relative',
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    progressBarFill: {
      height: '100%',
      borderRadius: 5,
    },
    milestoneTick: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      width: 1.5,
      backgroundColor: colors.border.subtle,
    },
    milestoneLabelsRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginTop: 4,
      paddingHorizontal: 2,
    },
    milestoneLabel: {
      fontSize: 9,
      fontWeight: '600',
      color: colors.text.muted,
    },
    pacingBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 6,
      paddingHorizontal: 10,
      borderRadius: radius.sm,
      borderWidth: 1,
      marginBottom: 12,
    },
    pacingLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      flex: 1,
    },
    pacingStatusText: {
      fontSize: 11,
      fontWeight: '800',
    },
    pacingProjectedText: {
      fontSize: 11,
      color: colors.text.secondary,
      fontWeight: '600',
    },
    targetMetricsGrid: {
      flexDirection: 'row',
      gap: 6,
    },
    targetMetricBox: {
      flex: 1,
      backgroundColor: colors.bg.elevated,
      borderRadius: radius.sm,
      paddingVertical: 8,
      paddingHorizontal: 6,
      alignItems: 'center',
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    targetMetricLabel: {
      fontSize: 8,
      fontWeight: '700',
      color: colors.text.muted,
      letterSpacing: 0.3,
      marginBottom: 2,
    },
    targetMetricVal: {
      fontSize: 13,
      fontWeight: '800',
      color: colors.text.primary,
      marginBottom: 1,
    },
    targetMetricSub: {
      fontSize: 8,
      color: colors.text.muted,
      fontWeight: '500',
    },

    // KPI Grid
    kpiGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: spacing.sm,
    },
    kpiCard: {
      flexBasis: '48%',
      flexGrow: 1,
      backgroundColor: colors.bg.card,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      padding: spacing.md,
      ...shadows.subtle,
    },
    kpiCardPrimary: {
      borderColor: `${colors.accent.primary}45`,
      backgroundColor: colors.bg.card,
    },
    kpiCardSuccess: {
      borderColor: `${colors.accent.success}45`,
      backgroundColor: colors.bg.card,
    },
    kpiCardWarn: {
      borderColor: `${colors.accent.warning}45`,
      backgroundColor: colors.bg.card,
    },
    kpiTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 6,
    },
    kpiLabel: {
      fontSize: 10,
      fontWeight: '800',
      color: colors.text.muted,
      letterSpacing: 0.6,
    },
    growthBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 5,
      paddingVertical: 2,
      borderRadius: 10,
      gap: 2,
    },
    growthText: {
      fontSize: 10,
      fontWeight: '800',
    },
    kpiValue: {
      fontSize: 18,
      fontWeight: '800',
      color: colors.text.primary,
      marginBottom: 4,
    },
    kpiFooterText: {
      fontSize: 11,
      fontWeight: '600',
      color: colors.text.secondary,
    },

    // Financial & Comparison Strip
    financialGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: spacing.sm,
    },
    financialCard: {
      flexBasis: '48%',
      flexGrow: 1,
      backgroundColor: colors.bg.card,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      padding: spacing.sm,
      ...shadows.subtle,
    },
    financialCardHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      marginBottom: 4,
    },
    stripLabel: {
      fontSize: 10,
      fontWeight: '600',
      color: colors.text.muted,
    },
    stripValue: {
      fontSize: 13,
      fontWeight: '800',
      color: colors.text.primary,
    },
    stripSub: {
      fontSize: 10,
      color: colors.text.muted,
      marginTop: 2,
      fontWeight: '500',
    },

    // Section Cards
    sectionCard: {
      backgroundColor: colors.bg.card,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      padding: spacing.md,
      ...shadows.card,
    },
    sectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: spacing.md,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
      paddingBottom: spacing.sm,
    },
    sectionTitleWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      flex: 1,
    },
    sectionTitle: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.text.primary,
    },
    sectionMeta: {
      fontSize: 11,
      fontWeight: '600',
      color: colors.text.muted,
    },
    emptyWrap: {
      paddingVertical: 24,
      alignItems: 'center',
      gap: 8,
    },
    emptyText: {
      fontSize: 13,
      color: colors.text.muted,
      fontWeight: '500',
      textAlign: 'center',
    },

    // Timeline
    timelineSummaryHeaderBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingVertical: 5,
      paddingHorizontal: 9,
      borderRadius: radius.full,
      backgroundColor: `${colors.accent.primary}15`,
      borderWidth: 1,
      borderColor: `${colors.accent.primary}35`,
    },
    timelineSummaryHeaderBtnText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.accent.primary,
    },
    timelineSubHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: spacing.xs,
      paddingHorizontal: 2,
    },
    timelineTapHint: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
    },
    timelineTapHintText: {
      fontSize: 10,
      fontWeight: '600',
      color: colors.accent.primary,
    },
    granularityContainer: {
      flexDirection: 'row',
      backgroundColor: colors.bg.elevated,
      borderRadius: radius.md,
      padding: 3,
      marginBottom: spacing.md,
      gap: 4,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    granularityPill: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 6,
      paddingHorizontal: 4,
      borderRadius: radius.sm,
      gap: 4,
    },
    granularityPillActive: {
      backgroundColor: colors.accent.primary,
      ...shadows.subtle,
    },
    granularityText: {
      fontSize: 10,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    granularityTextActive: {
      color: '#FFFFFF',
      fontWeight: '800',
    },
    trendList: {
      gap: 8,
    },
    trendRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingVertical: 6,
      paddingHorizontal: 6,
      borderRadius: radius.md,
    },
    trendRowPressed: {
      backgroundColor: `${colors.accent.primary}15`,
    },
    trendDateCol: {
      width: 78,
      justifyContent: 'center',
    },
    trendDate: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.text.primary,
    },
    trendSubLabel: {
      fontSize: 8.5,
      color: colors.text.muted,
      marginTop: 1,
      fontWeight: '500',
    },
    trendBarsColumn: {
      flex: 1,
      gap: 3,
      justifyContent: 'center',
    },
    trendBarContainer: {
      height: 11,
      backgroundColor: colors.bg.elevated,
      borderRadius: 6,
      overflow: 'hidden',
    },
    trendBarFill: {
      height: '100%',
      borderRadius: 6,
    },
    trendSubMeta: {
      fontSize: 9,
      color: colors.text.muted,
      fontWeight: '600',
    },
    trendMeta: {
      width: 84,
      alignItems: 'flex-end',
    },
    trendAmount: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.text.primary,
    },
    trendOrdersCount: {
      fontSize: 9,
      fontWeight: '500',
      color: colors.text.muted,
    },

    // Highlights
    highlightRow: {
      flexDirection: 'row',
      gap: spacing.sm,
    },
    highlightBox: {
      flex: 1,
      backgroundColor: colors.bg.elevated,
      borderRadius: radius.md,
      padding: spacing.md,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    highlightLabel: {
      fontSize: 10,
      fontWeight: '800',
      color: colors.text.muted,
      letterSpacing: 0.6,
      marginBottom: 4,
    },
    highlightVal: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.text.primary,
      marginBottom: 2,
    },
    highlightSub: {
      fontSize: 11,
      fontWeight: '600',
      color: colors.accent.primary,
    },

    // List Cards
    listItemCard: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
      gap: spacing.sm,
    },
    rankBadge: {
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: colors.bg.elevated,
      justifyContent: 'center',
      alignItems: 'center',
    },
    rankText: {
      fontSize: 11,
      fontWeight: '800',
      color: colors.text.secondary,
    },
    listItemMain: {
      flex: 1,
    },
    listTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 6,
    },
    listItemTitle: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.text.primary,
      flex: 1,
    },
    listItemAmount: {
      fontSize: 13,
      fontWeight: '800',
      color: colors.text.primary,
    },
    listItemSub: {
      fontSize: 11,
      color: colors.text.muted,
      marginTop: 2,
    },
    listProgressRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginTop: 5,
    },
    smallProgressTrack: {
      flex: 1,
      height: 5,
      backgroundColor: colors.bg.elevated,
      borderRadius: 3,
      overflow: 'hidden',
    },
    smallProgressFill: {
      height: '100%',
      borderRadius: 3,
    },
    listShareText: {
      fontSize: 10,
      fontWeight: '600',
      color: colors.text.muted,
    },
    listBottomRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginTop: 5,
    },
    metaMutedText: {
      fontSize: 11,
      fontWeight: '600',
      color: colors.text.muted,
    },
    paidText: {
      fontSize: 11,
      fontWeight: '700',
    },
    dueText: {
      fontSize: 11,
      fontWeight: '700',
    },

    // Log Cards & Filter Pills
    statusPillsRow: {
      flexDirection: 'row',
      gap: 6,
      flexWrap: 'wrap',
    },
    statusPill: {
      paddingVertical: 5,
      paddingHorizontal: 10,
      borderRadius: 14,
      backgroundColor: colors.bg.card,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    statusPillActive: {
      backgroundColor: `${colors.accent.primary}18`,
      borderColor: colors.accent.primary,
    },
    statusPillText: {
      fontSize: 11,
      fontWeight: '600',
      color: colors.text.secondary,
    },
    statusPillTextActive: {
      color: colors.accent.primary,
      fontWeight: '700',
    },
    orderCard: {
      backgroundColor: colors.bg.elevated,
      borderRadius: radius.md,
      padding: spacing.md,
      marginBottom: spacing.sm,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    orderCardHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
      marginBottom: 4,
    },
    orderCustomer: {
      fontSize: 13.5,
      fontWeight: '700',
      color: colors.text.primary,
      marginBottom: 2,
    },
    orderDate: {
      fontSize: 11,
      color: colors.text.muted,
    },
    statusTag: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 10,
    },
    statusTagText: {
      fontSize: 9,
      fontWeight: '800',
    },
    orderItemsSummary: {
      fontSize: 11.5,
      color: colors.text.secondary,
      marginBottom: 8,
    },
    orderFooterRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      borderTopWidth: 1,
      borderTopColor: colors.border.subtle,
      paddingTop: 7,
    },
    orderTotalVal: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.text.primary,
    },
    loadMoreBtn: {
      marginTop: spacing.xs,
      paddingVertical: 10,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.border.accent,
      backgroundColor: colors.accent.primaryMuted,
      alignItems: 'center',
    },
    loadMoreBtnText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.accent.primary,
    },

    // Modals
    modalBg: {
      flex: 1,
      backgroundColor: 'rgba(0, 0, 0, 0.65)',
      justifyContent: 'center',
      alignItems: 'center',
      padding: spacing.lg,
    },
    modalContent: {
      width: '92%',
      maxWidth: 440,
      maxHeight: '88%',
      backgroundColor: colors.bg.card,
      borderRadius: radius.xl,
      padding: spacing.xl,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      ...shadows.elevated,
    },
    modalHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: spacing.md,
    },
    modalTitle: {
      fontSize: 16,
      fontWeight: '800',
      color: colors.text.primary,
    },
    modalSubTitle: {
      fontSize: 11,
      fontWeight: '600',
      color: colors.text.muted,
      marginTop: 2,
    },
    modalDesc: {
      fontSize: 12,
      color: colors.text.secondary,
      lineHeight: 18,
      marginBottom: spacing.md,
    },
    inputLabel: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.text.secondary,
      marginBottom: 4,
      marginTop: 6,
    },
    modalInput: {
      backgroundColor: colors.bg.elevated,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: radius.md,
      paddingHorizontal: spacing.md,
      paddingVertical: 8,
      fontSize: 13,
      color: colors.text.primary,
      marginBottom: spacing.sm,
    },
    dateInputRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    calendarIconBtn: {
      width: 38,
      height: 38,
      borderRadius: radius.md,
      backgroundColor: `${colors.accent.primary}15`,
      borderWidth: 1,
      borderColor: `${colors.accent.primary}35`,
      justifyContent: 'center',
      alignItems: 'center',
    },
    targetPreviewBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: `${colors.accent.success}15`,
      paddingVertical: 6,
      paddingHorizontal: 10,
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: `${colors.accent.success}30`,
      marginBottom: spacing.xs,
    },
    targetPreviewText: {
      fontSize: 12,
      color: colors.accent.success,
      fontWeight: '600',
    },
    presetButtonsRow: {
      flexDirection: 'row',
      gap: 6,
      marginBottom: spacing.md,
      flexWrap: 'wrap',
    },
    presetBtn: {
      paddingVertical: 6,
      paddingHorizontal: 12,
      borderRadius: radius.sm,
      backgroundColor: colors.bg.elevated,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    presetBtnActive: {
      backgroundColor: colors.accent.primary,
      borderColor: colors.accent.primary,
    },
    presetBtnText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    presetBtnTextActive: {
      color: '#FFFFFF',
      fontWeight: '800',
    },
    switchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
    },
    switchTitle: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.text.primary,
    },
    switchSub: {
      fontSize: 11,
      color: colors.text.muted,
      marginTop: 2,
    },
    modalPrimaryBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.accent.primary,
      borderRadius: radius.md,
      paddingVertical: 12,
      marginTop: spacing.sm,
    },
    modalPrimaryBtnText: {
      color: '#FFFFFF',
      fontSize: 14,
      fontWeight: '800',
    },

    // Product Breakdown Modal
    productSummaryModalContent: {
      maxHeight: '88%',
      maxWidth: 480,
      padding: spacing.lg,
    },
    modalSegmentContainer: {
      flexDirection: 'row',
      backgroundColor: colors.bg.elevated,
      borderRadius: radius.md,
      padding: 3,
      marginBottom: spacing.sm,
      gap: 4,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    modalSegmentBtn: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 7,
      paddingHorizontal: 6,
      borderRadius: radius.sm,
    },
    modalSegmentBtnActive: {
      backgroundColor: colors.accent.primary,
    },
    modalSegmentText: {
      fontSize: 11,
      fontWeight: '600',
      color: colors.text.secondary,
    },
    modalSegmentTextActive: {
      color: '#FFFFFF',
      fontWeight: '800',
    },
    modalKpiCardsRow: {
      flexDirection: 'row',
      gap: spacing.sm,
      marginBottom: spacing.sm,
    },
    modalKpiCard: {
      flex: 1,
      backgroundColor: colors.bg.elevated,
      borderRadius: radius.md,
      padding: spacing.sm,
      borderWidth: 1,
    },
    modalKpiLabel: {
      fontSize: 9.5,
      fontWeight: '800',
      color: colors.text.muted,
      letterSpacing: 0.4,
    },
    modalKpiValue: {
      fontSize: 16,
      fontWeight: '800',
      marginTop: 2,
    },
    modalKpiSub: {
      fontSize: 10,
      color: colors.text.muted,
      marginTop: 2,
    },
    modalFilterRow: {
      flexDirection: 'row',
      gap: 8,
      marginBottom: spacing.sm,
      alignItems: 'center',
    },
    modalSearchBox: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.bg.elevated,
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      paddingHorizontal: 8,
      height: 34,
      gap: 6,
    },
    modalSearchInput: {
      flex: 1,
      fontSize: 12,
      color: colors.text.primary,
      paddingVertical: 0,
    },
    modalSortGroup: {
      flexDirection: 'row',
      gap: 4,
    },
    modalSortBtn: {
      paddingVertical: 6,
      paddingHorizontal: 9,
      borderRadius: radius.sm,
      backgroundColor: colors.bg.elevated,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    modalSortBtnActive: {
      backgroundColor: colors.accent.primary,
      borderColor: colors.accent.primary,
    },
    modalSortBtnText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    modalSortBtnTextActive: {
      color: '#FFFFFF',
    },
    modalProductScroll: {
      maxHeight: 280,
      marginBottom: spacing.sm,
    },
    modalProductCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingVertical: 9,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
    },
    modalRankBadge: {
      width: 26,
      height: 26,
      borderRadius: 13,
      backgroundColor: `${colors.accent.success}18`,
      justifyContent: 'center',
      alignItems: 'center',
    },
    modalRankText: {
      fontSize: 10.5,
      fontWeight: '800',
      color: colors.accent.success,
    },
    modalProductName: {
      fontSize: 12.5,
      fontWeight: '700',
      color: colors.text.primary,
      flex: 1,
    },
    modalProductAmount: {
      fontSize: 12.5,
      fontWeight: '800',
      color: colors.accent.success,
    },
    modalProductSub: {
      fontSize: 10.5,
      color: colors.text.muted,
      marginTop: 2,
    },
    modalFooterRow: {
      flexDirection: 'row',
      gap: spacing.sm,
      marginTop: 4,
    },
    modalSecondaryActionBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingVertical: 10,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.border.accent,
      backgroundColor: colors.accent.primaryMuted,
    },
    modalSecondaryActionBtnText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.accent.primary,
    },
    modalPrimaryActionBtn: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 10,
      borderRadius: radius.md,
      backgroundColor: colors.accent.primary,
    },
    modalPrimaryActionBtnText: {
      fontSize: 13,
      fontWeight: '800',
      color: '#FFFFFF',
    },

    // Drill-down details
    drillSection: {
      marginBottom: spacing.md,
      paddingBottom: spacing.sm,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
    },
    drillLabel: {
      fontSize: 11,
      fontWeight: '800',
      color: colors.text.muted,
      textTransform: 'uppercase',
      marginBottom: 4,
    },
    drillVal: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.text.primary,
    },
    drillSub: {
      fontSize: 12,
      color: colors.text.secondary,
      marginTop: 2,
    },
    drillItemRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingVertical: 4,
    },
    drillItemPrice: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.text.primary,
    },
  });
};

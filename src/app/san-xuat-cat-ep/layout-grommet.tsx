import { authenticatedFetch } from '@/lib/authenticated-fetch';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';

type GrommetView = 'history' | 'in' | 'out';
type GrommetAction = 'in' | 'out';
type GrommetRow = {
  id: number;
  qr_code: string;
  maday: string;
  quantity: number;
  status: string;
  scanned_at: string;
  action: GrommetAction;
};
type GrommetCursor = {
  scannedAt: string;
  action: GrommetAction;
  id: number;
};
type Permissions = { scanIn: boolean; scanOut: boolean; deleteHistory: boolean };
type Filters = Record<string, string>;
type Notice = { type: 'ok' | 'error'; text: string };

const API_URL = '/api/san-xuat-cat-ep/layout-grommet';
const PAGE_SIZE = 100;
const VIEW_OPTIONS: { key: GrommetView; label: string }[] = [
  { key: 'history', label: 'Lịch sử quét' },
  { key: 'in', label: 'Quét nhập' },
  { key: 'out', label: 'Quét xuất' },
];
const EMPTY_PERMISSIONS: Permissions = {
  scanIn: false,
  scanOut: false,
  deleteHistory: false,
};

function createFilters(): Record<GrommetView, Filters> {
  return { history: {}, in: {}, out: {} };
}

function formatQuantity(quantity: number): string {
  return new Intl.NumberFormat('vi-VN').format(quantity);
}

function rowKey(row: GrommetRow): string {
  return `${row.action}-${row.id}`;
}

export default function LayoutGrommetScreen() {
  const { width } = useWindowDimensions();
  const compact = Platform.OS !== 'web' || width < 760;
  const scanInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const requestId = useRef(0);
  const [activeView, setActiveView] = useState<GrommetView>('history');
  const [filters, setFilters] = useState<Record<GrommetView, Filters>>(createFilters);
  const [rows, setRows] = useState<GrommetRow[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [cursor, setCursor] = useState<GrommetCursor | null>(null);
  const [permissions, setPermissions] = useState(EMPTY_PERMISSIONS);
  const [scanValue, setScanValue] = useState('');
  const [scanning, setScanning] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [deletingQr, setDeletingQr] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const currentFilters = filters[activeView];

  const loadRows = useCallback(
    async (view: GrommetView, viewFilters: Filters, append = false, pageCursor?: GrommetCursor) => {
      const request = ++requestId.current;
      if (!append) {
        setLoading(true);
        setRows([]);
        setHasMore(false);
        setCursor(null);
      }
      try {
        const params = new URLSearchParams({ view });
        Object.entries(viewFilters).forEach(([key, value]) => {
          if (value.trim()) params.set(key, value.trim());
        });
        if (append && pageCursor) {
          params.set('cursor_at', pageCursor.scannedAt);
          params.set('cursor_action', pageCursor.action);
          params.set('cursor_id', String(pageCursor.id));
        }
        const response = await authenticatedFetch(`${API_URL}?${params.toString()}`, {
          cache: 'no-store',
        });
        const data = await response.json();
        if (request !== requestId.current) return;
        if (!response.ok) {
          setNotice({ type: 'error', text: data.error || 'Không tải được dữ liệu Grommet.' });
          return;
        }
        const nextRows: GrommetRow[] = Array.isArray(data.rows) ? data.rows : [];
        setRows((current) => (append ? [...current, ...nextRows] : nextRows));
        setHasMore(Boolean(data.hasMore));
        setCursor(data.nextCursor || null);
        if (data.permissions) setPermissions(data.permissions);
      } catch {
        if (request === requestId.current) {
          setNotice({ type: 'error', text: 'Lỗi kết nối khi tải dữ liệu Grommet.' });
        }
      } finally {
        if (request === requestId.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadRows(activeView, currentFilters);
    }, 180);
    return () => {
      clearTimeout(timer);
      requestId.current += 1;
    };
  }, [activeView, currentFilters, loadRows]);

  useEffect(() => {
    if (activeView === 'history') return;
    const frame = requestAnimationFrame(() => scanInputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [activeView]);

  const updateFilter = (key: string, value: string) => {
    setDeletingQr(null);
    setFilters((current) => ({
      ...current,
      [activeView]: { ...current[activeView], [key]: value },
    }));
  };

  const clearFilters = () => {
    setFilters((current) => ({ ...current, [activeView]: {} }));
    setDeletingQr(null);
  };

  const handleScan = async () => {
    const qrCode = scanValue.trim();
    if (!qrCode || scanning || (activeView !== 'in' && activeView !== 'out')) return;
    const canScan = activeView === 'in' ? permissions.scanIn : permissions.scanOut;
    if (!canScan) {
      setNotice({ type: 'error', text: 'Tài khoản chưa được cấp quyền quét tại mục này.' });
      return;
    }
    setScanValue('');
    setScanning(true);
    setNotice(null);
    try {
      const response = await authenticatedFetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ qr_code: qrCode, target: activeView }),
      });
      const data = await response.json();
      if (!response.ok) {
        setNotice({ type: 'error', text: data.error || 'Không thể xử lý mã quét.' });
        return;
      }
      setNotice({
        type: 'ok',
        text: `${activeView === 'in' ? 'Đã quét nhập' : 'Đã quét xuất'} ${data.qr_code} · ${data.status}.`,
      });
      await loadRows(activeView, currentFilters);
    } catch {
      setNotice({ type: 'error', text: 'Lỗi kết nối khi xử lý mã quét.' });
    } finally {
      setScanning(false);
      requestAnimationFrame(() => scanInputRef.current?.focus());
    }
  };

  const handleDeleteHistory = async (qrCode: string) => {
    if (!permissions.deleteHistory) {
      setNotice({ type: 'error', text: 'Tài khoản chưa được cấp quyền xóa lịch sử Grommet.' });
      return;
    }
    if (deletingQr !== qrCode) {
      setDeletingQr(qrCode);
      return;
    }
    try {
      const response = await authenticatedFetch(
        `${API_URL}?qr_code=${encodeURIComponent(qrCode)}`,
        { method: 'DELETE' }
      );
      const data = await response.json();
      if (!response.ok) {
        setNotice({ type: 'error', text: data.error || 'Không thể xóa lịch sử Grommet.' });
        return;
      }
      setDeletingQr(null);
      setNotice({
        type: 'ok',
        text: `Đã xóa ${data.deletedIn} lượt quét vào và ${data.deletedOut} lượt quét ra của ${qrCode}. Tồn kho không bị xóa.`,
      });
      await loadRows(activeView, currentFilters);
    } catch {
      setNotice({ type: 'error', text: 'Lỗi kết nối khi xóa lịch sử Grommet.' });
    }
  };

  const loadMore = async () => {
    if (!hasMore || loadingMore || !cursor) return;
    setLoadingMore(true);
    await loadRows(activeView, currentFilters, true, cursor);
  };

  const activeTitle =
    activeView === 'history'
      ? 'Lịch sử quét Grommet'
      : activeView === 'in'
        ? 'Quét nhập gia công Grommet'
        : 'Quét xuất gia công Grommet';
  const canScan = activeView === 'in' ? permissions.scanIn : permissions.scanOut;
  const searchFields =
    activeView === 'history'
      ? [
          ['qr_code', 'Mã QR', 'Tìm mã QR'],
          ['maday', 'Mã dây', 'Tìm mã dây'],
          ['quantity', 'Số lượng', 'Tìm số lượng'],
          ['status', 'Trạng thái', 'Tìm trạng thái'],
          ['scanned_at', 'Thời gian', 'Tìm thời gian'],
        ]
      : [
          ['qr_code', 'Mã QR', 'Tìm mã QR'],
          ['maday', 'Mã dây', 'Tìm mã dây'],
          ['quantity', 'Số lượng', 'Tìm số lượng'],
          ['scanned_at', 'Thời gian', 'Tìm thời gian'],
        ];

  const renderRow = ({ item }: { item: GrommetRow }) => {
    const confirming = deletingQr === item.qr_code;
    return compact ? (
      <View style={styles.mobileCard}>
        <View style={styles.mobileCardTop}>
          <Text style={styles.qrText}>{item.qr_code}</Text>
          <Text style={[styles.actionBadge, item.action === 'in' ? styles.inBadge : styles.outBadge]}>
            {item.action === 'in' ? 'QUÉT VÀO' : 'QUÉT RA'}
          </Text>
        </View>
        <Text style={styles.rowText}>
          {item.maday} · SL {formatQuantity(item.quantity)}
        </Text>
        <Text style={styles.statusText}>{item.status}</Text>
        <Text style={styles.timeText}>{item.scanned_at}</Text>
        {activeView === 'history' && permissions.deleteHistory ? (
          confirming ? (
            <View style={styles.deleteActions}>
              <Pressable
                accessibilityRole="button"
                onPress={() => void handleDeleteHistory(item.qr_code)}
                style={[styles.deleteButton, styles.confirmDeleteButton]}
              >
                <Text style={[styles.deleteButtonText, styles.confirmDeleteText]}>Xác nhận xóa cả vào và ra</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => setDeletingQr(null)} style={styles.cancelDeleteButton}>
                <Text style={styles.cancelDeleteText}>Hủy</Text>
              </Pressable>
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              onPress={() => void handleDeleteHistory(item.qr_code)}
              style={styles.deleteButton}
            >
              <Text style={styles.deleteButtonText}>Xóa lịch sử mã này</Text>
            </Pressable>
          )
        ) : null}
      </View>
    ) : (
      <View style={styles.tableRow}>
        <Text numberOfLines={1} style={[styles.qrText, styles.qrColumn]}>{item.qr_code}</Text>
        <Text numberOfLines={1} style={[styles.rowText, styles.wireColumn]}>{item.maday}</Text>
        <Text numberOfLines={1} style={[styles.rowText, styles.quantityColumn]}>
          {formatQuantity(item.quantity)}
        </Text>
        {activeView === 'history' ? (
          <Text style={[styles.actionBadge, item.action === 'in' ? styles.inBadge : styles.outBadge, styles.actionColumn]}>
            {item.action === 'in' ? 'Vào' : 'Ra'}
          </Text>
        ) : null}
        <Text numberOfLines={1} style={[styles.statusText, styles.statusColumn]}>{item.status}</Text>
        <Text numberOfLines={1} style={[styles.timeText, styles.timeColumn]}>{item.scanned_at}</Text>
        {activeView === 'history' && permissions.deleteHistory ? (
          <View style={styles.actionColumn}>
            {confirming ? (
              <View style={styles.deleteActions}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void handleDeleteHistory(item.qr_code)}
                  style={[styles.deleteButton, styles.confirmDeleteButton]}
                >
                  <Text style={[styles.deleteButtonText, styles.confirmDeleteText]}>Xác nhận</Text>
                </Pressable>
                <Pressable accessibilityRole="button" onPress={() => setDeletingQr(null)} style={styles.cancelDeleteButton}>
                  <Text style={styles.cancelDeleteText}>Hủy</Text>
                </Pressable>
              </View>
            ) : (
              <Pressable
                accessibilityRole="button"
                onPress={() => void handleDeleteHistory(item.qr_code)}
                style={styles.deleteButton}
              >
                <Text style={styles.deleteButtonText}>Xóa cả mã</Text>
              </Pressable>
            )}
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <View style={[styles.container, compact && styles.containerCompact]}>
      <View style={styles.header}>
        <View style={styles.headerCopy}>
          <Text style={styles.title}>Layout Grommet</Text>
          <Text style={styles.subtitle}>
            Quản lý quét nhập, quét xuất và trạng thái gia công từ tồn kho Layout BTP.
          </Text>
        </View>
        <View style={styles.loadingSlot}>
          {loading ? <ActivityIndicator color="#2563eb" /> : null}
        </View>
      </View>

      <View style={styles.tabs}>
        {VIEW_OPTIONS.map((option) => (
          <Pressable
            key={option.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: activeView === option.key }}
            onPress={() => {
              setActiveView(option.key);
              setNotice(null);
              setDeletingQr(null);
            }}
            style={[styles.tab, activeView === option.key && styles.tabActive]}
          >
            <Text style={[styles.tabText, activeView === option.key && styles.tabTextActive]}>
              {option.label}
            </Text>
          </Pressable>
        ))}
      </View>

      {activeView !== 'history' ? (
        <View style={styles.scanCard}>
          <View style={styles.scanCopy}>
            <Text style={styles.scanTitle}>
              {activeView === 'in' ? 'Quét nhập' : 'Quét xuất'}
            </Text>
            <Text style={styles.scanDescription}>
              {activeView === 'in'
                ? 'Chỉ nhận mã đang có trong tồn kho; trạng thái tồn chuyển sang Gia công Grommet.'
                : 'Chỉ nhận mã đang có trong tồn kho; trạng thái tồn chuyển sang Hoàn thành gia công Grommet.'}
            </Text>
          </View>
          <View style={styles.scanInputWrap}>
            <TextInput
              ref={scanInputRef}
              value={scanValue}
              onChangeText={setScanValue}
              onSubmitEditing={() => void handleScan()}
              placeholder="Quét QR mã tồn kho rồi nhấn Enter"
              placeholderTextColor="#94a3b8"
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="done"
              editable={canScan && !scanning}
              style={styles.scanInput}
            />
            {scanning ? <ActivityIndicator color="#2563eb" /> : null}
          </View>
          {!canScan ? (
            <Text style={styles.permissionHint}>Tài khoản chưa được cấp quyền quét mục này.</Text>
          ) : null}
        </View>
      ) : null}

      <View
        accessibilityLiveRegion="polite"
        style={[styles.noticeSlot, !notice && styles.noticeSlotEmpty, notice?.type === 'error' && styles.noticeError]}
      >
        <Text
          numberOfLines={2}
          style={[styles.noticeText, notice?.type === 'error' && styles.noticeErrorText]}
        >
          {notice?.text || ''}
        </Text>
      </View>

      <View style={styles.dataPanel}>
        <View style={styles.dataHeader}>
          <View style={styles.dataTitleWrap}>
            <Text style={styles.dataTitle}>{activeTitle}</Text>
            <Text style={styles.dataDescription}>
              {activeView === 'history'
                ? 'Nhật ký hợp nhất lượt quét vào và quét ra; xóa một mã sẽ xóa cả hai loại nhật ký.'
                : activeView === 'in'
                  ? 'Danh sách các mã đã đưa vào gia công Grommet.'
                  : 'Danh sách các mã đã hoàn thành gia công Grommet.'}
            </Text>
          </View>
          <Text style={styles.loadedCount}>{rows.length} dòng đang tải</Text>
        </View>

        <View style={styles.filterGrid}>
          {searchFields.map(([key, label, placeholder]) => (
            <View key={key} style={[styles.filterField, compact && styles.filterFieldCompact]}>
              <Text style={styles.filterLabel}>{label}</Text>
              <TextInput
                value={currentFilters[key] || ''}
                onChangeText={(value) => updateFilter(key, value)}
                placeholder={placeholder}
                placeholderTextColor="#94a3b8"
                style={styles.filterInput}
              />
            </View>
          ))}
          {activeView === 'history' ? (
            <View style={[styles.filterField, compact && styles.filterFieldCompact]}>
              <Text style={styles.filterLabel}>Loại quét</Text>
              <View style={styles.actionFilters}>
                {[
                  { value: '', label: 'Tất cả' },
                  { value: 'in', label: 'Quét vào' },
                  { value: 'out', label: 'Quét ra' },
                ].map((option) => (
                  <Pressable
                    key={option.value || 'all'}
                    accessibilityRole="button"
                    accessibilityState={{ selected: (currentFilters.action || '') === option.value }}
                    onPress={() => updateFilter('action', option.value)}
                    style={[
                      styles.actionFilter,
                      (currentFilters.action || '') === option.value && styles.actionFilterActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.actionFilterText,
                        (currentFilters.action || '') === option.value && styles.actionFilterTextActive,
                      ]}
                    >
                      {option.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}
          <Pressable accessibilityRole="button" onPress={clearFilters} style={styles.clearButton}>
            <Text style={styles.clearButtonText}>Xóa lọc</Text>
          </Pressable>
        </View>

        <FlatList
          key={`${activeView}-${compact ? 'compact' : 'wide'}`}
          data={rows}
          keyExtractor={rowKey}
          renderItem={renderRow}
          initialNumToRender={16}
          maxToRenderPerBatch={16}
          windowSize={7}
          removeClippedSubviews={Platform.OS !== 'web'}
          ListHeaderComponent={
            compact ? undefined : (
              <View style={styles.tableHeader}>
                <Text style={[styles.headerCell, styles.qrColumn]}>Mã QR</Text>
                <Text style={[styles.headerCell, styles.wireColumn]}>Mã dây</Text>
                <Text style={[styles.headerCell, styles.quantityColumn]}>Số lượng</Text>
                {activeView === 'history' ? (
                  <Text style={[styles.headerCell, styles.actionColumn]}>Loại</Text>
                ) : null}
                <Text style={[styles.headerCell, styles.statusColumn]}>Trạng thái</Text>
                <Text style={[styles.headerCell, styles.timeColumn]}>Thời gian quét</Text>
                {activeView === 'history' && permissions.deleteHistory ? (
                  <Text style={[styles.headerCell, styles.actionColumn]}>Thao tác</Text>
                ) : null}
              </View>
            )
          }
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <Text style={styles.emptyText}>
              {loading ? 'Đang tải...' : `Chưa có dữ liệu phù hợp trong mục ${activeTitle}.`}
            </Text>
          }
          ListFooterComponent={
            hasMore ? (
              <Pressable
                accessibilityRole="button"
                disabled={loadingMore}
                onPress={() => void loadMore()}
                style={[styles.loadMoreButton, loadingMore && styles.disabledButton]}
              >
                {loadingMore ? (
                  <ActivityIndicator color="#2563eb" />
                ) : (
                  <Text style={styles.loadMoreText}>Tải thêm {PAGE_SIZE} dòng</Text>
                )}
              </Pressable>
            ) : undefined
          }
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    minHeight: 0,
    padding: 18,
    gap: 12,
    backgroundColor: '#f8fafc',
  },
  containerCompact: {
    padding: 10,
    gap: 8,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  headerCopy: { flex: 1 },
  title: { color: '#0f172a', fontSize: 22, fontWeight: '800' },
  subtitle: { marginTop: 4, color: '#64748b', fontSize: 12 },
  loadingSlot: { width: 28, alignItems: 'center' },
  tabs: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  tab: {
    minHeight: 38,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: '#dbe3ee',
    borderRadius: 9,
    backgroundColor: '#ffffff',
  },
  tabActive: { borderColor: '#2563eb', backgroundColor: '#2563eb' },
  tabText: { color: '#475569', fontSize: 12, fontWeight: '700' },
  tabTextActive: { color: '#ffffff' },
  scanCard: {
    padding: 13,
    gap: 9,
    borderWidth: 1,
    borderColor: '#bfdbfe',
    borderRadius: 12,
    backgroundColor: '#eff6ff',
  },
  scanCopy: { gap: 3 },
  scanTitle: { color: '#1e3a8a', fontSize: 14, fontWeight: '800' },
  scanDescription: { color: '#475569', fontSize: 11 },
  scanInputWrap: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  scanInput: {
    flex: 1,
    minHeight: 44,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    backgroundColor: '#ffffff',
    color: '#0f172a',
    fontSize: 14,
  },
  permissionHint: { color: '#b45309', fontSize: 11 },
  noticeSlot: {
    minHeight: 34,
    justifyContent: 'center',
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: '#bbf7d0',
    borderRadius: 8,
    backgroundColor: '#f0fdf4',
  },
  noticeSlotEmpty: { borderColor: 'transparent', backgroundColor: 'transparent' },
  noticeError: { borderColor: '#fecaca', backgroundColor: '#fef2f2' },
  noticeText: { color: '#166534', fontSize: 11, fontWeight: '600' },
  noticeErrorText: { color: '#b91c1c' },
  dataPanel: {
    flex: 1,
    minHeight: 220,
    padding: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 12,
    backgroundColor: '#ffffff',
  },
  dataHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 10,
  },
  dataTitleWrap: { flex: 1, gap: 3 },
  dataTitle: { color: '#0f172a', fontSize: 15, fontWeight: '800' },
  dataDescription: { color: '#64748b', fontSize: 10 },
  loadedCount: { color: '#64748b', fontSize: 10, fontWeight: '600' },
  filterGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-end',
    gap: 8,
    paddingBottom: 10,
  },
  filterField: { flexGrow: 1, flexBasis: 145, maxWidth: 250, gap: 4 },
  filterFieldCompact: { flexBasis: '46%', maxWidth: '100%' },
  filterLabel: { color: '#475569', fontSize: 10, fontWeight: '700' },
  filterInput: {
    minHeight: 36,
    paddingHorizontal: 9,
    borderWidth: 1,
    borderColor: '#dbe3ee',
    borderRadius: 7,
    backgroundColor: '#ffffff',
    color: '#0f172a',
    fontSize: 11,
  },
  actionFilters: { minHeight: 36, flexDirection: 'row', alignItems: 'center', gap: 3 },
  actionFilter: {
    minHeight: 32,
    justifyContent: 'center',
    paddingHorizontal: 8,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 7,
    backgroundColor: '#ffffff',
  },
  actionFilterActive: { borderColor: '#2563eb', backgroundColor: '#eff6ff' },
  actionFilterText: { color: '#475569', fontSize: 10, fontWeight: '600' },
  actionFilterTextActive: { color: '#1d4ed8' },
  clearButton: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 7,
    backgroundColor: '#f1f5f9',
  },
  clearButtonText: { color: '#475569', fontSize: 11, fontWeight: '700' },
  tableHeader: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
    backgroundColor: '#f8fafc',
  },
  headerCell: { color: '#64748b', fontSize: 10, fontWeight: '800' },
  tableRow: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  qrColumn: { flex: 2, minWidth: 100 },
  wireColumn: { flex: 1, minWidth: 70 },
  quantityColumn: { width: 76, textAlign: 'right' },
  actionColumn: { width: 72 },
  statusColumn: { flex: 1.5, minWidth: 110 },
  timeColumn: { flex: 1.5, minWidth: 130 },
  qrText: { color: '#0f172a', fontSize: 10, fontWeight: '700' },
  rowText: { color: '#334155', fontSize: 10 },
  statusText: { color: '#334155', fontSize: 10 },
  timeText: { color: '#64748b', fontSize: 9 },
  actionBadge: {
    alignSelf: 'flex-start',
    overflow: 'hidden',
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: 9,
    fontSize: 9,
    fontWeight: '800',
    textAlign: 'center',
  },
  inBadge: { color: '#166534', backgroundColor: '#dcfce7' },
  outBadge: { color: '#1d4ed8', backgroundColor: '#dbeafe' },
  deleteButton: {
    alignSelf: 'flex-start',
    minHeight: 28,
    justifyContent: 'center',
    paddingHorizontal: 8,
    borderRadius: 6,
    backgroundColor: '#fee2e2',
  },
  deleteButtonText: { color: '#b91c1c', fontSize: 9, fontWeight: '700' },
  confirmDeleteButton: { backgroundColor: '#b91c1c' },
  confirmDeleteText: { color: '#ffffff' },
  deleteActions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 7 },
  cancelDeleteButton: {
    minHeight: 28,
    justifyContent: 'center',
    paddingHorizontal: 8,
    borderRadius: 6,
    backgroundColor: '#f1f5f9',
  },
  cancelDeleteText: { color: '#475569', fontSize: 9, fontWeight: '700' },
  mobileCard: {
    gap: 5,
    padding: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  mobileCardTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  listContent: { flexGrow: 1, paddingBottom: 8 },
  emptyText: { padding: 24, color: '#64748b', fontSize: 12, textAlign: 'center' },
  loadMoreButton: {
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
    borderWidth: 1,
    borderColor: '#bfdbfe',
    borderRadius: 8,
    backgroundColor: '#eff6ff',
  },
  loadMoreText: { color: '#1d4ed8', fontSize: 11, fontWeight: '700' },
  disabledButton: { opacity: 0.6 },
});

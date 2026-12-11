import { authenticatedFetch } from '@/lib/authenticated-fetch';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';

type ViewName = 'stock' | 'history' | 'groups';
type XoanRow = {
  id?: number;
  qr_code: string;
  maday: string;
  masp: string;
  quantity: number;
  action?: 'in' | 'out';
  status: string;
  location: string;
  scanned_at: string;
};
type GroupRow = {
  id: string;
  masp: string;
  name: string;
  status: string;
  updated_at: string;
  item_count: number;
  completed_count: number;
  stock_count?: number;
};
type Permissions = {
  scanIn: boolean;
  scanOut: boolean;
  deleteHistory: boolean;
  editGroups: boolean;
};
type Notice = { type: 'ok' | 'error'; text: string };
type Cursor =
  | { scannedAt: string; id: number }
  | { scannedAt: string; qrCode: string };

const API_URL = '/api/san-xuat-cat-ep/layout-xoan-day';
const EMPTY_PERMISSIONS: Permissions = {
  scanIn: false,
  scanOut: false,
  deleteHistory: false,
  editGroups: false,
};
const VIEWS: { key: ViewName; label: string }[] = [
  { key: 'stock', label: 'Tồn xoắn dây' },
  { key: 'history', label: 'Lịch sử quét' },
  { key: 'groups', label: 'Nhóm xoắn dây' },
];

function quantityText(value: number): string {
  return new Intl.NumberFormat('vi-VN').format(value);
}

export default function LayoutXoanDayScreen() {
  const { width } = useWindowDimensions();
  const compact = Platform.OS !== 'web' || width < 760;
  const scanRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const requestId = useRef(0);
  const [activeView, setActiveView] = useState<ViewName>('stock');
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [rows, setRows] = useState<XoanRow[]>([]);
  const [groups, setGroups] = useState<GroupRow[]>([]);
  const [groupStats, setGroupStats] = useState<GroupRow[]>([]);
  const [permissions, setPermissions] = useState(EMPTY_PERMISSIONS);
  const [cursor, setCursor] = useState<Cursor | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [scanValue, setScanValue] = useState('');
  const [scanning, setScanning] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [confirmQr, setConfirmQr] = useState<string | null>(null);
  const [groupModal, setGroupModal] = useState(false);
  const [groupId, setGroupId] = useState('');
  const [groupItemsText, setGroupItemsText] = useState('');
  const [savingGroup, setSavingGroup] = useState(false);

  const load = useCallback(
    async (append = false, nextCursor?: Cursor) => {
      const request = ++requestId.current;
      if (!append) {
        setLoading(true);
        setRows([]);
        setGroups([]);
        setCursor(null);
        setHasMore(false);
      }
      try {
        const params = new URLSearchParams({ view: activeView });
        Object.entries(filters).forEach(([key, value]) => {
          if (value.trim()) params.set(key, value.trim());
        });
        if (append && nextCursor) {
          params.set('cursor_time', nextCursor.scannedAt);
          if ('id' in nextCursor) params.set('cursor_id', String(nextCursor.id));
          if ('qrCode' in nextCursor) params.set('cursor_qr', nextCursor.qrCode);
        }
        const response = await authenticatedFetch(`${API_URL}?${params.toString()}`, {
          cache: 'no-store',
        });
        const data = await response.json();
        if (request !== requestId.current) return;
        if (!response.ok) {
          setNotice({ type: 'error', text: data.error || 'Không tải được dữ liệu xoắn dây.' });
          return;
        }
        setPermissions(data.permissions || EMPTY_PERMISSIONS);
        if (activeView === 'stock') {
          setGroupStats(Array.isArray(data.groupStats) ? data.groupStats : []);
        }
        if (activeView === 'groups') {
          setGroups(Array.isArray(data.rows) ? data.rows : []);
          setHasMore(false);
          setCursor(null);
        } else {
          const nextRows: XoanRow[] = Array.isArray(data.rows) ? data.rows : [];
          setRows((current) => (append ? [...current, ...nextRows] : nextRows));
          setHasMore(Boolean(data.hasMore));
          setCursor(data.nextCursor || null);
        }
      } catch {
        if (request === requestId.current) {
          setNotice({ type: 'error', text: 'Lỗi kết nối khi tải Layout Xoắn dây.' });
        }
      } finally {
        if (request === requestId.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [activeView, filters]
  );

  useEffect(() => {
    const timer = setTimeout(() => void load(), 180);
    return () => {
      clearTimeout(timer);
      requestId.current += 1;
    };
  }, [load]);

  useEffect(() => {
    if (activeView !== 'stock' && activeView !== 'history') return;
    const frame = requestAnimationFrame(() => scanRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [activeView]);

  const setFilter = (key: string, value: string) => {
    setFilters((current) => ({ ...current, [key]: value }));
  };

  const handleScan = async (target: 'in' | 'out') => {
    const qrCode = scanValue.trim();
    if (!qrCode || scanning) return;
    const canScan = target === 'in' ? permissions.scanIn : permissions.scanOut;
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
        body: JSON.stringify({ qr_code: qrCode, target }),
      });
      const data = await response.json();
      if (!response.ok) {
        if (data.needs_group) {
          setGroupId('');
          setGroupItemsText(`${data.maday || ''}\t${data.quantity || 0}\t${data.qr_code || qrCode}`);
          setGroupModal(true);
        }
        setNotice({ type: 'error', text: data.error || 'Không thể xử lý mã quét xoắn dây.' });
        return;
      }
      setNotice({
        type: 'ok',
        text: `${target === 'in' ? 'Đã quét nhập' : 'Đã quét xuất'} ${data.qr_code} · ${data.status}${
          data.group ? ` · Nhóm ${data.group.name || data.group.group_id}` : ''
        }`,
      });
      await load();
    } catch {
      setNotice({ type: 'error', text: 'Lỗi kết nối khi quét xoắn dây.' });
    } finally {
      setScanning(false);
      requestAnimationFrame(() => scanRef.current?.focus());
    }
  };

  const handleDeleteHistory = async (qrCode: string, action?: 'in' | 'out') => {
    if (!permissions.deleteHistory) {
      setNotice({ type: 'error', text: 'Tài khoản chưa được cấp quyền xóa lịch sử xoắn dây.' });
      return;
    }
    const confirmKey = `${action || 'in'}:${qrCode}`;
    if (confirmQr !== confirmKey) {
      setConfirmQr(confirmKey);
      return;
    }
    try {
      const response = await authenticatedFetch(
        `${API_URL}?qr_code=${encodeURIComponent(qrCode)}${action ? `&action=${action}` : ''}`,
        { method: 'DELETE' }
      );
      const data = await response.json();
      if (!response.ok) {
        setNotice({ type: 'error', text: data.error || 'Không thể xóa lịch sử xoắn dây.' });
        return;
      }
      setConfirmQr(null);
      setNotice({ type: 'ok', text: `Đã xóa lịch sử và tồn xoắn dây của ${qrCode}.` });
      await load();
    } catch {
      setNotice({ type: 'error', text: 'Lỗi kết nối khi xóa lịch sử xoắn dây.' });
    }
  };

  const openGroupModal = () => {
    if (!permissions.editGroups) {
      setNotice({ type: 'error', text: 'Tài khoản chưa được cấp quyền tạo/sửa nhóm xoắn dây.' });
      return;
    }
    setGroupModal(true);
  };

  const editGroup = async (group: GroupRow) => {
    setGroupId(group.id);
    const response = await authenticatedFetch(
      `${API_URL}?view=group_items&group_id=${encodeURIComponent(group.id)}`,
      { cache: 'no-store' }
    );
    const data = await response.json();
    if (response.ok && Array.isArray(data.items)) {
      setGroupItemsText(
        data.items
          .map((item: { maday: string; required_quantity: number; qr_code: string }) =>
            `${item.maday}\t${item.required_quantity || 0}\t${item.qr_code || ''}`
          )
          .join('\n')
      );
    } else {
      setGroupItemsText('');
    }
    setGroupModal(true);
  };

  const deleteGroup = async (groupIdToDelete: string) => {
    if (!permissions.editGroups) {
      setNotice({ type: 'error', text: 'Tài khoản chưa được cấp quyền xóa nhóm xoắn dây.' });
      return;
    }
    if (confirmQr !== `group:${groupIdToDelete}`) {
      setConfirmQr(`group:${groupIdToDelete}`);
      return;
    }
    try {
      const response = await authenticatedFetch(
        `${API_URL}?target=group&group_id=${encodeURIComponent(groupIdToDelete)}`,
        { method: 'DELETE' }
      );
      const data = await response.json();
      if (!response.ok) {
        setNotice({ type: 'error', text: data.error || 'Không thể xóa nhóm xoắn dây.' });
        return;
      }
      setConfirmQr(null);
      setNotice({ type: 'ok', text: `Đã xóa nhóm xoắn dây ${groupIdToDelete}.` });
      await load();
    } catch {
      setNotice({ type: 'error', text: 'Lỗi kết nối khi xóa nhóm xoắn dây.' });
    }
  };

  const saveGroup = async () => {
    const items = groupItemsText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [maday, quantity = '0', qrCode = ''] = line.split('\t');
        return { maday: maday.trim(), quantity: Number(quantity), qr_code: qrCode.trim() };
      });
    if (items.length === 0) {
      setNotice({ type: 'error', text: 'Nhóm cần có danh sách mã dây.' });
      return;
    }
    setSavingGroup(true);
    setNotice(null);
    try {
      const response = await authenticatedFetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target: 'group',
          id: groupId.trim(),
          masp: '',
          name: '',
          items,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        setNotice({ type: 'error', text: data.error || 'Không lưu được nhóm xoắn dây.' });
        return;
      }
      setGroupModal(false);
      setGroupId('');
      setGroupItemsText('');
      setNotice({ type: 'ok', text: `Đã lưu nhóm ${data.id} với ${data.item_count} mã dây.` });
      await load();
    } catch {
      setNotice({ type: 'error', text: 'Lỗi kết nối khi lưu nhóm xoắn dây.' });
    } finally {
      setSavingGroup(false);
    }
  };

  const filterFields =
    activeView === 'stock' || activeView === 'history'
      ? [
          ['qr_code', 'Mã QR'],
          ['maday', 'Mã dây'],
          ['masp', 'Mã sản phẩm'],
          ['quantity', 'Số lượng'],
          ['status', 'Trạng thái'],
        ]
      : activeView === 'groups'
        ? [
            ['masp', 'Mã sản phẩm'],
            ['name', 'Tên nhóm'],
          ]
        : [
            ['masp', 'Mã sản phẩm'],
            ['maday', 'Mã dây'],
          ];

  const renderStockRow = ({ item }: { item: XoanRow }) => (
    <View style={styles.tableRow}>
      <Text numberOfLines={1} style={[styles.cellStrong, styles.colQr]}>{item.qr_code}</Text>
      <Text numberOfLines={1} style={[styles.cell, styles.colWire]}>{item.maday}</Text>
      <Text numberOfLines={1} style={[styles.cell, styles.colMasp]}>{item.masp || '—'}</Text>
      <Text
        numberOfLines={1}
        style={[
          styles.cell,
          styles.colQty,
        ]}
      >
        {quantityText(item.quantity)}
      </Text>
      <Text numberOfLines={1} style={[styles.waitingStatus, styles.colStatus]}>{item.status}</Text>
      <Text numberOfLines={1} style={[styles.cell, styles.colLocation]}>{item.location}</Text>
    </View>
  );

  const renderHistoryRow = ({ item }: { item: XoanRow }) => (
    <View style={styles.tableRow}>
      <Text numberOfLines={1} style={[styles.cellStrong, styles.colQr]}>{item.qr_code}</Text>
      <Text numberOfLines={1} style={[styles.cell, styles.colWire]}>{item.maday}</Text>
      <Text numberOfLines={1} style={[styles.cell, styles.colMasp]}>{item.masp || '—'}</Text>
      <Text numberOfLines={1} style={[styles.cell, styles.colQty]}>{quantityText(item.quantity)}</Text>
      <Text
        style={[
          styles.actionBadge,
          item.action === 'in' ? styles.actionIn : styles.actionOut,
          styles.colAction,
        ]}
      >
        {item.action === 'in' ? 'Quét vào' : 'Quét ra'}
      </Text>
      <Text numberOfLines={1} style={[styles.cell, styles.colStatus]}>{item.status}</Text>
      {activeView === 'history' && permissions.deleteHistory ? (
        <View style={styles.colDelete}>
          {confirmQr === `${item.action || 'in'}:${item.qr_code}` ? (
            <View style={styles.confirmRow}>
              <Pressable
                accessibilityRole="button"
                onPress={() => void handleDeleteHistory(item.qr_code, item.action)}
                style={styles.confirmButton}
              >
                <Text style={styles.confirmText}>Xác nhận</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => setConfirmQr(null)}
                style={styles.cancelButton}
              >
                <Text style={styles.cancelText}>Hủy</Text>
              </Pressable>
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              onPress={() => void handleDeleteHistory(item.qr_code, item.action)}
              style={styles.deleteButton}
            >
              <Text style={styles.deleteText}>Xóa</Text>
            </Pressable>
          )}
        </View>
      ) : null}
    </View>
  );

  const renderGroupRow = ({ item }: { item: GroupRow }) => (
    <View style={styles.groupCard}>
      <View style={styles.groupHeader}>
        <View>
          <Text style={styles.groupTitle}>{item.name || item.id}</Text>
          <Text style={styles.subtle}>{item.masp} · ID {item.id}</Text>
        </View>
        <Text style={styles.groupCount}>
          {item.completed_count}/{item.item_count} dây
        </Text>
      </View>
      {permissions.editGroups ? (
        <View style={styles.groupActions}>
          <Pressable
            accessibilityRole="button"
            onPress={() => void editGroup(item)}
            style={styles.editButton}
          >
            <Text style={styles.editText}>Sửa mã dây</Text>
          </Pressable>
          {confirmQr === `group:${item.id}` ? (
            <>
              <Pressable
                accessibilityRole="button"
                onPress={() => void deleteGroup(item.id)}
                style={styles.confirmButton}
              >
                <Text style={styles.confirmText}>Xác nhận xóa</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => setConfirmQr(null)}
                style={styles.cancelButton}
              >
                <Text style={styles.cancelText}>Hủy</Text>
              </Pressable>
            </>
          ) : (
            <Pressable
              accessibilityRole="button"
              onPress={() => void deleteGroup(item.id)}
              style={styles.deleteButton}
            >
              <Text style={styles.deleteText}>Xóa</Text>
            </Pressable>
          )}
        </View>
      ) : null}
    </View>
  );

  const loadMore = async () => {
    if (!hasMore || loadingMore || !cursor) return;
    setLoadingMore(true);
    await load(true, cursor);
  };

  const title =
    activeView === 'stock'
      ? 'Tồn Layout Xoắn dây'
      : activeView === 'history'
        ? 'Lịch sử quét nhập/xuất'
        : activeView === 'groups'
          ? 'Nhóm xoắn dây'
          : 'Thống kê bộ theo tồn xoắn dây';

  return (
    <View style={[styles.container, compact && styles.containerCompact]}>
      <View style={styles.header}>
        <View style={styles.headerCopy}>
          <Text style={styles.title}>Layout Xoắn dây</Text>
          <Text style={styles.subtitle}>Quản lý nhập, xuất, tồn và cấu trúc nhóm mã dây.</Text>
        </View>
        <View style={styles.loadingSlot}>{loading ? <ActivityIndicator color="#2563eb" /> : null}</View>
      </View>

      <View style={styles.tabs}>
        {VIEWS.map((view) => (
          <Pressable
            key={view.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: activeView === view.key }}
            onPress={() => {
              setActiveView(view.key);
              setFilters({});
              setConfirmQr(null);
              setNotice(null);
            }}
            style={[styles.tab, activeView === view.key && styles.tabActive]}
          >
            <Text style={[styles.tabText, activeView === view.key && styles.tabTextActive]}>
              {view.label}
            </Text>
          </Pressable>
        ))}
      </View>

      {(activeView === 'stock' || activeView === 'history') ? (
        <View style={styles.scanGrid}>
          {activeView === 'stock' ? (
            <>
              <View style={styles.scanCard}>
                <Text style={styles.scanTitle}>Quét nhập xoắn dây</Text>
                <View style={styles.scanRow}>
                  <TextInput
                    ref={scanRef}
                    value={scanValue}
                    onChangeText={setScanValue}
                    onSubmitEditing={() => void handleScan('in')}
                    editable={!scanning}
                    placeholder="Quét QR có trong tồn Layout BTP"
                    style={styles.scanInput}
                  />
                  {scanning ? <ActivityIndicator color="#2563eb" /> : null}
                </View>
              </View>
              <View style={styles.scanCard}>
                <Text style={styles.scanTitle}>Quét xuất xoắn dây</Text>
                <View style={styles.scanRow}>
                  <TextInput
                    value={scanValue}
                    onChangeText={setScanValue}
                    onSubmitEditing={() => void handleScan('out')}
                    editable={!scanning}
                    placeholder="Quét QR đang có trong tồn xoắn dây"
                    style={styles.scanInput}
                  />
                  {scanning ? <ActivityIndicator color="#2563eb" /> : null}
                </View>
              </View>
            </>
          ) : null}
        </View>
      ) : null}

      <View
        accessibilityLiveRegion="polite"
        style={[
          styles.noticeSlot,
          !notice && styles.noticeSlotEmpty,
          notice?.type === 'error' && styles.noticeError,
        ]}
      >
        <Text style={[styles.notice, notice?.type === 'error' && styles.noticeErrorText]}>
          {notice?.text || ''}
        </Text>
      </View>

      <View style={styles.dataPanel}>
        <View style={styles.dataHeader}>
          <View>
            <Text style={styles.dataTitle}>{title}</Text>
            <Text style={styles.subtle}>
              {activeView === 'stock'
                ? 'Chỉ hiển thị mã đang giữ tại Layout Xoắn dây.'
                : activeView === 'history'
                  ? 'Mỗi mã ghi độc nhất cho quét vào và quét ra.'
                  : activeView === 'groups'
                    ? 'Nhóm theo mã sản phẩm và danh sách mã dây.'
                    : 'Tổng hợp tồn theo mã sản phẩm và mã dây.'}
            </Text>
          </View>
          {activeView === 'groups' ? (
            <Pressable accessibilityRole="button" onPress={openGroupModal} style={styles.primaryButton}>
              <Text style={styles.primaryText}>Tạo/sửa nhóm</Text>
            </Pressable>
          ) : null}
        </View>

        <View style={styles.filterGrid}>
          {filterFields.map(([key, label]) => (
            <View key={key} style={styles.filterField}>
              <Text style={styles.filterLabel}>{label}</Text>
              <TextInput
                value={filters[key] || ''}
                onChangeText={(value) => setFilter(key, value)}
                placeholder={`Tìm ${label.toLowerCase()}`}
                style={styles.filterInput}
              />
            </View>
          ))}
          <Pressable
            accessibilityRole="button"
            onPress={() => setFilters({})}
            style={styles.clearButton}
          >
            <Text style={styles.clearText}>Xóa lọc</Text>
          </Pressable>
        </View>

        {activeView === 'stock' ? (
          <View style={styles.bundleStatsPanel}>
            <Text style={styles.bundleStatsTitle}>Thống kê theo nhóm xoắn dây</Text>
            {groupStats.length === 0 ? (
              <Text style={styles.subtle}>Chưa có nhóm xoắn dây.</Text>
            ) : (
              <View style={styles.bundleStatsGrid}>
                {groupStats.slice(0, 12).map((group) => (
                  <View key={group.id} style={styles.bundleStatsCard}>
                    <Text numberOfLines={1} style={styles.bundleStatsName}>
                      Nhóm {group.id}
                    </Text>
                    <Text style={[styles.bundleStatsValue, (group.stock_count || 0) === 0 && styles.zeroQuantity]}>
                      {quantityText(group.stock_count || 0)} tồn
                    </Text>
                    <Text style={styles.subtle}>
                      {group.completed_count}/{group.item_count} dây hoàn thành
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </View>
        ) : null}

        {activeView === 'groups' ? (
          <FlatList
            data={groups}
            keyExtractor={(item) => item.id}
            renderItem={renderGroupRow}
            ListEmptyComponent={<Text style={styles.empty}>{loading ? 'Đang tải...' : 'Chưa có nhóm xoắn dây.'}</Text>}
          />
        ) : (
          <FlatList
            data={rows}
            keyExtractor={(item, index) =>
              item.id ? `history-${item.id}` : `stock-${item.qr_code}-${index}`
            }
            renderItem={activeView === 'history' ? renderHistoryRow : renderStockRow}
            initialNumToRender={16}
            maxToRenderPerBatch={16}
            windowSize={7}
            removeClippedSubviews={Platform.OS !== 'web'}
            ListHeaderComponent={
              compact ? undefined : (
                <View style={styles.tableHeader}>
                  <Text style={[styles.headerCell, styles.colQr]}>Mã QR</Text>
                  <Text style={[styles.headerCell, styles.colWire]}>Mã dây</Text>
                  <Text style={[styles.headerCell, styles.colMasp]}>Mã SP</Text>
                  <Text style={[styles.headerCell, styles.colQty]}>Số lượng</Text>
                  {activeView === 'history' ? (
                    <Text style={[styles.headerCell, styles.colAction]}>Loại</Text>
                  ) : null}
                  <Text style={[styles.headerCell, styles.colStatus]}>Trạng thái</Text>
                  {activeView === 'stock' ? (
                    <Text style={[styles.headerCell, styles.colLocation]}>Vị trí</Text>
                  ) : null}
                  {activeView === 'history' && permissions.deleteHistory ? (
                    <Text style={[styles.headerCell, styles.colDelete]}>Thao tác</Text>
                  ) : null}
                </View>
              )
            }
            ListFooterComponent={
              hasMore ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={loadingMore}
                  onPress={() => void loadMore()}
                  style={styles.loadMore}
                >
                  {loadingMore ? (
                    <ActivityIndicator color="#2563eb" />
                  ) : (
                    <Text style={styles.loadMoreText}>Tải thêm 100 dòng</Text>
                  )}
                </Pressable>
              ) : undefined
            }
            ListEmptyComponent={
              <Text style={styles.empty}>{loading ? 'Đang tải...' : 'Chưa có dữ liệu phù hợp.'}</Text>
            }
          />
        )}
      </View>

      <Modal visible={groupModal} transparent animationType="fade" onRequestClose={() => setGroupModal(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Tạo/sửa nhóm xoắn dây</Text>
              <Pressable accessibilityRole="button" onPress={() => setGroupModal(false)}>
                <Text style={styles.modalClose}>Đóng</Text>
              </Pressable>
            </View>
            {groupId ? (
              <Text style={styles.modalHint}>Đang sửa nhóm #{groupId}</Text>
            ) : (
              <Text style={styles.modalHint}>Nhóm mới sẽ được tạo với ID tự tăng.</Text>
            )}
            <Text style={styles.modalHint}>Một dòng: Mã dây[TAB]Số lượng[TAB]QR tùy chọn</Text>
            <TextInput
              value={groupItemsText}
              onChangeText={setGroupItemsText}
              multiline
              textAlignVertical="top"
              placeholder={'WIRE-001\t100\t\nWIRE-002\t100\t'}
              style={styles.modalTextArea}
            />
            <Pressable
              accessibilityRole="button"
              disabled={savingGroup}
              onPress={() => void saveGroup()}
              style={styles.primaryButton}
            >
              <Text style={styles.primaryText}>{savingGroup ? 'Đang lưu...' : 'Lưu nhóm'}</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, minHeight: 0, padding: 18, gap: 12, backgroundColor: '#f8fafc' },
  containerCompact: { padding: 10, gap: 8 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerCopy: { flex: 1 },
  title: { color: '#0f172a', fontSize: 22, fontWeight: '800' },
  subtitle: { marginTop: 4, color: '#64748b', fontSize: 12 },
  loadingSlot: { width: 28, alignItems: 'center' },
  tabs: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tab: { minHeight: 38, justifyContent: 'center', paddingHorizontal: 14, borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 9, backgroundColor: '#fff' },
  tabActive: { borderColor: '#2563eb', backgroundColor: '#2563eb' },
  tabText: { color: '#475569', fontSize: 12, fontWeight: '700' },
  tabTextActive: { color: '#fff' },
  scanGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  scanCard: { flexGrow: 1, flexBasis: 280, minWidth: 260, gap: 7, padding: 12, borderWidth: 1, borderColor: '#bfdbfe', borderRadius: 10, backgroundColor: '#eff6ff' },
  scanTitle: { color: '#1e40af', fontSize: 12, fontWeight: '800' },
  scanRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  scanInput: { flex: 1, minHeight: 42, paddingHorizontal: 11, borderWidth: 1, borderColor: '#93c5fd', borderRadius: 8, backgroundColor: '#fff', color: '#0f172a', fontSize: 13 },
  noticeSlot: { minHeight: 34, justifyContent: 'center', paddingHorizontal: 10, borderRadius: 8, backgroundColor: '#dcfce7' },
  noticeSlotEmpty: { backgroundColor: 'transparent' },
  noticeError: { backgroundColor: '#fee2e2' },
  notice: { color: '#166534', fontSize: 11, fontWeight: '600' },
  noticeErrorText: { color: '#991b1b' },
  dataPanel: { flex: 1, minHeight: 220, gap: 10, padding: 12, borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 12, backgroundColor: '#fff' },
  dataHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  dataTitle: { color: '#0f172a', fontSize: 15, fontWeight: '800' },
  subtle: { color: '#64748b', fontSize: 10, marginTop: 3 },
  filterGrid: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', gap: 8 },
  filterField: { flexGrow: 1, flexBasis: 145, minWidth: 130, gap: 4 },
  filterLabel: { color: '#475569', fontSize: 10, fontWeight: '700' },
  filterInput: { minHeight: 36, paddingHorizontal: 9, borderWidth: 1, borderColor: '#dbe3ee', borderRadius: 7, color: '#0f172a', fontSize: 11 },
  clearButton: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 11, borderRadius: 7, backgroundColor: '#f1f5f9' },
  clearText: { color: '#475569', fontSize: 11, fontWeight: '700' },
  tableHeader: { minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, borderBottomWidth: 1, borderBottomColor: '#cbd5e1', backgroundColor: '#f8fafc' },
  headerCell: { color: '#64748b', fontSize: 10, fontWeight: '800' },
  tableRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, borderBottomWidth: 1, borderBottomColor: '#e2e8f0' },
  cellStrong: { color: '#0f172a', fontSize: 10, fontWeight: '700' },
  cell: { color: '#334155', fontSize: 10 },
  colQr: { flex: 2.2, minWidth: 0 },
  colWire: { flex: 1.2, minWidth: 0 },
  colMasp: { flex: 1.2, minWidth: 0 },
  colQty: { flex: 0.7, minWidth: 0, textAlign: 'right' },
  colAction: { flex: 0.9, minWidth: 0, textAlign: 'center' },
  colStatus: { flex: 1.5, minWidth: 0 },
  colLocation: { flex: 1.3, minWidth: 0 },
  colDelete: { flex: 1, minWidth: 0 },
  waitingStatus: { color: '#b45309', fontSize: 10, fontWeight: '700' },
  zeroQuantity: { color: '#dc2626', fontSize: 11, fontWeight: '900' },
  groupActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 8 },
  editButton: { minHeight: 28, justifyContent: 'center', paddingHorizontal: 8, borderRadius: 6, backgroundColor: '#dbeafe' },
  editText: { color: '#1d4ed8', fontSize: 9, fontWeight: '700' },
  bundleStatsPanel: { gap: 6, padding: 8, borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 8, backgroundColor: '#f8fafc' },
  bundleStatsTitle: { color: '#334155', fontSize: 11, fontWeight: '800' },
  bundleStatsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  bundleStatsCard: { flexGrow: 1, flexBasis: 180, minWidth: 150, gap: 2, padding: 8, borderWidth: 1, borderColor: '#dbe3ee', borderRadius: 7, backgroundColor: '#fff' },
  bundleStatsName: { color: '#0f172a', fontSize: 10, fontWeight: '800' },
  bundleStatsValue: { color: '#0f766e', fontSize: 12, fontWeight: '800' },
  actionBadge: { overflow: 'hidden', paddingVertical: 4, borderRadius: 9, fontSize: 9, fontWeight: '800', textAlign: 'center' },
  actionIn: { color: '#166534', backgroundColor: '#dcfce7' },
  actionOut: { color: '#1d4ed8', backgroundColor: '#dbeafe' },
  confirmRow: { flexDirection: 'row', gap: 4 },
  confirmButton: { minHeight: 28, justifyContent: 'center', paddingHorizontal: 7, borderRadius: 6, backgroundColor: '#b91c1c' },
  confirmText: { color: '#fff', fontSize: 9, fontWeight: '700' },
  cancelButton: { minHeight: 28, justifyContent: 'center', paddingHorizontal: 7, borderRadius: 6, backgroundColor: '#e2e8f0' },
  cancelText: { color: '#475569', fontSize: 9, fontWeight: '700' },
  deleteButton: { alignSelf: 'flex-start', minHeight: 28, justifyContent: 'center', paddingHorizontal: 8, borderRadius: 6, backgroundColor: '#fee2e2' },
  deleteText: { color: '#b91c1c', fontSize: 9, fontWeight: '700' },
  primaryButton: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 8, backgroundColor: '#2563eb' },
  primaryText: { color: '#fff', fontSize: 11, fontWeight: '800' },
  loadMore: { minHeight: 40, alignItems: 'center', justifyContent: 'center', marginTop: 8, borderWidth: 1, borderColor: '#bfdbfe', borderRadius: 8, backgroundColor: '#eff6ff' },
  loadMoreText: { color: '#1d4ed8', fontSize: 11, fontWeight: '700' },
  empty: { padding: 24, color: '#64748b', textAlign: 'center', fontSize: 12 },
  groupCard: { padding: 12, borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 9, backgroundColor: '#fff', marginBottom: 8 },
  groupHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  groupTitle: { color: '#0f172a', fontSize: 13, fontWeight: '800' },
  groupCount: { color: '#0f766e', fontSize: 12, fontWeight: '800' },
  modalBackdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16, backgroundColor: 'rgba(15,23,42,.45)' },
  modalCard: { width: '100%', maxWidth: 620, gap: 8, padding: 16, borderRadius: 12, backgroundColor: '#fff' },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  modalTitle: { color: '#0f172a', fontSize: 16, fontWeight: '800' },
  modalClose: { color: '#475569', fontSize: 11, fontWeight: '700' },
  modalInput: { minHeight: 40, paddingHorizontal: 10, borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, color: '#0f172a', fontSize: 12 },
  modalHint: { color: '#64748b', fontSize: 10 },
  modalTextArea: { minHeight: 140, padding: 10, borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, color: '#0f172a', fontSize: 12 },
});

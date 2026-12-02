import { authenticatedFetch } from '@/lib/authenticated-fetch';
import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams, useRouter } from 'expo-router';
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
import type { StyleProp, TextStyle } from 'react-native';

type Panel = 'history' | 'inventory' | 'bundles' | 'orders' | 'total';
type InventoryRow = {
  qr_code: string;
  maday: string;
  quantity: number;
  status: string;
  scanned_at: string;
};
type HistoryRow = Omit<InventoryRow, 'status'> & { id: number };
type OrderRow = { masp: string; quantity: number; updated_at: string };
type BundleRow = {
  masp: string;
  tensanpham: string;
  madays: { maday: string; quantity: number }[];
  bundleCount: number;
  orderQuantity: number | null;
};
type Permissions = { scan: boolean; delete: boolean; editOrders: boolean };
type PlanOrder = { masp: string; quantity: number };
type Notice = { type: 'ok' | 'error'; text: string };

const API_URL = '/api/san-xuat-cat-ep/layout-tong-btp';
const PANEL_OPTIONS: { key: Panel; label: string }[] = [
  { key: 'history', label: 'Lịch sử quét' },
  { key: 'inventory', label: 'Tồn kho' },
  { key: 'bundles', label: 'Thống kê bộ' },
  { key: 'orders', label: 'Đơn kế hoạch' },
  { key: 'total', label: 'Tồn + phiếu chờ' },
];

function formatQuantity(quantity: number): string {
  return new Intl.NumberFormat('vi-VN').format(quantity);
}

function cell(value: unknown): string {
  return String(value ?? '').replace(/[\t\r\n]+/g, ' ').trim();
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await Clipboard.setStringAsync(text);
    return true;
  } catch {
    return false;
  }
}

function fileStamp(): string {
  const date = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(
    date.getHours()
  )}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

type TableData = { headers: string[]; rows: (string | number)[][] };

function getPanelTableData(
  panel: Panel,
  historyRows: HistoryRow[],
  inventoryRows: InventoryRow[],
  orderRows: OrderRow[],
  bundleRows: BundleRow[]
): TableData {
  if (panel === 'history') {
    return {
      headers: ['STT', 'Mã QR', 'Mã dây', 'Số lượng', 'Thời gian quét'],
      rows: historyRows.map((row, index) => [
        index + 1,
        cell(row.qr_code),
        cell(row.maday),
        row.quantity,
        cell(row.scanned_at),
      ]),
    };
  }
  if (panel === 'inventory') {
    return {
      headers: ['STT', 'Mã QR', 'Mã dây', 'Số lượng', 'Trạng thái', 'Thời gian vào Layout'],
      rows: inventoryRows.map((row, index) => [
        index + 1,
        cell(row.qr_code),
        cell(row.maday),
        row.quantity,
        cell(row.status),
        cell(row.scanned_at),
      ]),
    };
  }
  if (panel === 'orders') {
    return {
      headers: ['STT', 'Mã sản phẩm', 'Số lượng kế hoạch', 'Cập nhật'],
      rows: orderRows.map((row, index) => [
        index + 1,
        cell(row.masp),
        row.quantity,
        cell(row.updated_at),
      ]),
    };
  }
  return {
    headers: [
      'STT',
      'Mã sản phẩm',
      'Tên sản phẩm',
      'Mã dây',
      'Số lượng mã dây',
      'Số bộ',
      'Số lượng đơn',
      'Trạng thái đơn',
    ],
    rows: bundleRows.flatMap((product, index) =>
      product.madays.map((item) => [
        index + 1,
        cell(product.masp),
        cell(product.tensanpham),
        cell(item.maday),
        item.quantity,
        product.bundleCount,
        product.orderQuantity ?? '',
        product.orderQuantity === null ? 'Không có đơn' : 'Có đơn',
      ])
    ),
  };
}

function parsePlanPaste(text: string): PlanOrder[] {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) throw new Error('Dán danh sách Mã SP và số lượng trước khi lưu.');

  const firstLine = lines[0];
  const separator = firstLine.includes('\t') ? '\t' : firstLine.includes(';') ? ';' : ',';
  const orders: PlanOrder[] = [];

  lines.forEach((line, index) => {
    const cells = line.split(separator).map((cell) => cell.trim());
    if (
      index === 0 &&
      cells.length >= 2 &&
      /^(masp|mã\s*sp|ma\s*sp)$/i.test(cells[0]) &&
      /^(số\s*lượng|so\s*luong|sl|quantity)$/i.test(cells[1])
    ) {
      return;
    }
    if (cells.length < 2 || !cells[0] || !/^\d+$/.test(cells[1])) {
      throw new Error(`Dòng ${index + 1} cần có Mã SP và số lượng nguyên dương.`);
    }
    const quantity = Number(cells[1]);
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      throw new Error(`Số lượng ở dòng ${index + 1} phải lớn hơn 0.`);
    }
    orders.push({ masp: cells[0], quantity });
  });

  if (orders.length === 0) throw new Error('Danh sách không có dòng đơn hàng hợp lệ.');
  return orders;
}

function TableHeader({
  cells,
}: {
  cells: { label: string; style: StyleProp<TextStyle> }[];
}) {
  return (
    <View style={styles.tableHeader}>
      {cells.map((cell) => (
        <Text key={cell.label} numberOfLines={1} style={[styles.tableHeading, cell.style]}>
          {cell.label}
        </Text>
      ))}
    </View>
  );
}

function HistoryTableRow({
  row,
  canDelete,
  confirming,
  onRequestDelete,
  onDelete,
  onCancel,
}: {
  row: HistoryRow;
  canDelete: boolean;
  confirming: boolean;
  onRequestDelete: (qrCode: string) => void;
  onDelete: (qrCode: string) => void;
  onCancel: () => void;
}) {
  return (
    <View style={styles.tableRow}>
      <Text numberOfLines={1} style={[styles.tableCellStrong, styles.qrColumn]}>
        {row.qr_code}
      </Text>
      <Text numberOfLines={1} style={[styles.tableCell, styles.madayColumn]}>
        {row.maday || '—'}
      </Text>
      <Text numberOfLines={1} style={[styles.tableCell, styles.quantityColumn]}>
        {formatQuantity(row.quantity)}
      </Text>
      <Text numberOfLines={1} style={[styles.tableCell, styles.timeColumn]}>
        {row.scanned_at}
      </Text>
      {canDelete && (
        <View style={styles.actionColumn}>
          {confirming ? (
            <View style={styles.confirmActions}>
              <Pressable
                accessibilityRole="button"
                onPress={() => onDelete(row.qr_code)}
                style={[styles.confirmButton, styles.confirmDeleteButton]}
              >
                <Text style={styles.confirmDeleteText}>Xác nhận</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={onCancel}
                style={styles.confirmButton}
              >
                <Text style={styles.cancelText}>Hủy</Text>
              </Pressable>
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Xóa ${row.qr_code} khỏi lịch sử quét Layout`}
              onPress={() => onRequestDelete(row.qr_code)}
              style={styles.deleteButton}
            >
              <Text style={styles.deleteButtonText}>Xóa</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

function InventoryTableRow({ row }: { row: InventoryRow }) {
  return (
    <View style={styles.tableRow}>
      <Text numberOfLines={1} style={[styles.tableCellStrong, styles.qrColumn]}>
        {row.qr_code}
      </Text>
      <Text numberOfLines={1} style={[styles.tableCell, styles.madayColumn]}>
        {row.maday || '—'}
      </Text>
      <Text numberOfLines={1} style={[styles.tableCell, styles.quantityColumn]}>
        {formatQuantity(row.quantity)}
      </Text>
      <Text
        numberOfLines={1}
        style={[
          styles.tableCellStrong,
          styles.statusColumn,
          row.status === 'Hoàn thành' ? styles.statusDone : styles.statusWaiting,
        ]}
      >
        {row.status}
      </Text>
      <Text numberOfLines={1} style={[styles.tableCell, styles.timeColumn]}>
        {row.scanned_at}
      </Text>
    </View>
  );
}

function OrderTableRow({ row }: { row: OrderRow }) {
  return (
    <View style={styles.tableRow}>
      <Text numberOfLines={1} style={[styles.tableCellStrong, styles.productColumn]}>
        {row.masp}
      </Text>
      <Text numberOfLines={1} style={[styles.tableCell, styles.quantityColumn]}>
        {formatQuantity(row.quantity)}
      </Text>
      <Text numberOfLines={1} style={[styles.tableCell, styles.timeColumn]}>
        {row.updated_at}
      </Text>
    </View>
  );
}

function BundleTableRow({ row }: { row: BundleRow }) {
  return (
    <View style={styles.bundleCard}>
      <View style={styles.bundleHeader}>
        <View style={styles.bundleProduct}>
          <Text numberOfLines={1} style={styles.tableCellStrong}>
            {row.masp}
          </Text>
          {row.tensanpham ? (
            <Text numberOfLines={1} style={styles.subtleText}>
              {row.tensanpham}
            </Text>
          ) : null}
        </View>
        <View style={styles.bundleSummary}>
          <Text style={styles.bundleCount}>{formatQuantity(row.bundleCount)} bộ</Text>
          <Text
            style={[
              styles.orderBadge,
              row.orderQuantity === null ? styles.noOrderBadge : styles.hasOrderBadge,
            ]}
          >
            {row.orderQuantity === null
              ? 'Không có đơn'
              : `Có đơn · ${formatQuantity(row.orderQuantity)}`}
          </Text>
        </View>
      </View>
      <View style={styles.madayList}>
        {row.madays.map((item) => (
          <View key={item.maday} style={styles.madayChip}>
            <Text numberOfLines={1} style={styles.madayChipCode}>
              {item.maday}
            </Text>
            <Text style={styles.madayChipQuantity}>{formatQuantity(item.quantity)}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

export default function LayoutTongBtpScreen() {
  const { width } = useWindowDimensions();
  const compact = Platform.OS !== 'web' || width < 760;
  const { panel: requestedPanel, q: requestedQuery } = useLocalSearchParams<{
    panel?: string | string[];
    q?: string | string[];
  }>();
  const router = useRouter();
  const panelParam = Array.isArray(requestedPanel) ? requestedPanel[0] : requestedPanel;
  const search = Array.isArray(requestedQuery) ? requestedQuery[0] || '' : requestedQuery || '';
  const activePanel = PANEL_OPTIONS.find((option) => option.key === panelParam)?.key ?? 'history';
  const scanInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const requestId = useRef(0);
  const historyRowsRef = useRef<HistoryRow[]>([]);

  const [qrInput, setQrInput] = useState('');
  const [planText, setPlanText] = useState('');
  const [historyRows, setHistoryRows] = useState<HistoryRow[]>([]);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [inventoryRows, setInventoryRows] = useState<InventoryRow[]>([]);
  const [bundleRows, setBundleRows] = useState<BundleRow[]>([]);
  const [orderRows, setOrderRows] = useState<OrderRow[]>([]);
  const [permissions, setPermissions] = useState<Permissions>({
    scan: false,
    delete: false,
    editOrders: false,
  });
  const [loading, setLoading] = useState(true);
  const [loadingMoreHistory, setLoadingMoreHistory] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [savingPlan, setSavingPlan] = useState(false);
  const [copying, setCopying] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [clearingOrders, setClearingOrders] = useState(false);
  const [confirmingQr, setConfirmingQr] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const loadPanel = useCallback(async (panel: Panel, query: string, appendHistory = false) => {
    const id = ++requestId.current;
    setLoading(true);
    try {
      const params = new URLSearchParams({ view: panel });
      if (query.trim()) params.set('q', query.trim());
      if (panel === 'history' && appendHistory) {
        const cursor = historyRowsRef.current[historyRowsRef.current.length - 1]?.id;
        if (cursor === undefined) return;
        params.set('before', String(cursor));
      }
      const response = await authenticatedFetch(`${API_URL}?${params.toString()}`, {
        cache: 'no-store',
      });
      const data = await response.json();
      if (id !== requestId.current) return;
      if (!response.ok) {
        setNotice({ type: 'error', text: data.error || 'Không tải được dữ liệu Layout Tổng BTP.' });
        return;
      }

      if (data.permissions) setPermissions(data.permissions);
      if (panel === 'history') {
        const nextRows: HistoryRow[] = Array.isArray(data.rows) ? data.rows : [];
        const rows = appendHistory ? [...historyRowsRef.current, ...nextRows] : nextRows;
        historyRowsRef.current = rows;
        setHistoryRows(rows);
        setHistoryHasMore(Boolean(data.historyHasMore));
      }
      if (panel === 'inventory') setInventoryRows(Array.isArray(data.rows) ? data.rows : []);
      if (panel === 'orders') setOrderRows(Array.isArray(data.rows) ? data.rows : []);
      if (panel === 'bundles' || panel === 'total') {
        setBundleRows(Array.isArray(data.rows) ? data.rows : []);
      }
    } catch {
      if (id === requestId.current) {
        setNotice({ type: 'error', text: 'Lỗi kết nối khi tải dữ liệu Layout Tổng BTP.' });
      }
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadPanel(activePanel, search);
    }, 200);
    return () => clearTimeout(timer);
  }, [activePanel, search, loadPanel]);

  useEffect(() => {
    requestAnimationFrame(() => scanInputRef.current?.focus());
  }, []);

  const loadMoreHistory = async () => {
    if (!historyHasMore || loadingMoreHistory) return;
    setLoadingMoreHistory(true);
    try {
      await loadPanel('history', search, true);
    } finally {
      setLoadingMoreHistory(false);
    }
  };

  const handleScan = async () => {
    const qrCode = qrInput.trim();
    if (!qrCode || scanning) return;
    if (!permissions.scan) {
      setNotice({ type: 'error', text: 'Tài khoản chưa được cấp quyền quét vào Layout.' });
      return;
    }
    setScanning(true);
    setNotice(null);
    try {
      const response = await authenticatedFetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ qr_code: qrCode }),
      });
      const data = await response.json();
      if (!response.ok) {
        setNotice({ type: 'error', text: data.error || 'Không thể quét mã vào Layout.' });
        return;
      }
      setQrInput('');
      setNotice({
        type: 'ok',
        text: `Đã nhập ${data.qr_code} · ${formatQuantity(Number(data.quantity))} · ${data.status}`,
      });
      await loadPanel(activePanel, search);
    } catch {
      setNotice({ type: 'error', text: 'Lỗi kết nối khi quét mã vào Layout.' });
    } finally {
      setScanning(false);
      requestAnimationFrame(() => scanInputRef.current?.focus());
    }
  };

  const handleDeleteHistory = async (qrCode: string) => {
    setNotice(null);
    try {
      const response = await authenticatedFetch(
        `${API_URL}?qr_code=${encodeURIComponent(qrCode)}`,
        { method: 'DELETE' }
      );
      const data = await response.json();
      if (!response.ok) {
        setNotice({ type: 'error', text: data.error || 'Không thể xóa lịch sử quét.' });
        return;
      }
      setConfirmingQr(null);
      setNotice({
        type: 'ok',
        text: data.restoredPending
          ? `Đã xóa ${qrCode} khỏi lịch sử quét và tồn kho; đã khôi phục phiếu chờ.`
          : `Đã xóa ${qrCode} khỏi lịch sử quét và tồn kho; không có phiếu để khôi phục.`,
      });
      await loadPanel(activePanel, search);
    } catch {
      setNotice({ type: 'error', text: 'Lỗi kết nối khi xóa lịch sử quét.' });
    }
  };

  const handleCopyPanel = async () => {
    const table = getPanelTableData(
      activePanel,
      historyRows,
      inventoryRows,
      orderRows,
      bundleRows
    );
    if (table.rows.length === 0) {
      setNotice({ type: 'error', text: 'Panel hiện tại không có dữ liệu để copy.' });
      return;
    }

    setCopying(true);
    setNotice(null);
    try {
      const text = [
        table.headers.join('\t'),
        ...table.rows.map((row) => row.map(cell).join('\t')),
      ].join('\n');
      const copied = await copyToClipboard(text);
      setNotice({
        type: copied ? 'ok' : 'error',
        text: copied
          ? `Đã copy ${table.rows.length} dòng đang tải trong panel.`
          : 'Không thể copy dữ liệu vào clipboard.',
      });
    } finally {
      setCopying(false);
    }
  };

  const handleExportPanel = async () => {
    if (exporting) return;
    if (Platform.OS !== 'web') {
      setNotice({ type: 'error', text: 'Xuất Excel hiện chỉ hỗ trợ trên bản web.' });
      return;
    }

    setExporting(true);
    setNotice(null);
    try {
      let exportHistoryRows = historyRows;
      if (activePanel === 'history') {
        const params = new URLSearchParams({ view: 'history', all: '1' });
        if (search.trim()) params.set('q', search.trim());
        const response = await authenticatedFetch(`${API_URL}?${params.toString()}`, {
          cache: 'no-store',
        });
        const data = await response.json();
        if (!response.ok) {
          setNotice({ type: 'error', text: data.error || 'Không tải được lịch sử để xuất Excel.' });
          return;
        }
        exportHistoryRows = Array.isArray(data.rows) ? data.rows : [];
      }

      const table = getPanelTableData(
        activePanel,
        exportHistoryRows,
        inventoryRows,
        orderRows,
        bundleRows
      );
      if (table.rows.length === 0) {
        setNotice({ type: 'error', text: 'Panel hiện tại không có dữ liệu để xuất Excel.' });
        return;
      }

      const XLSX = await import('xlsx');
      const workbook = XLSX.utils.book_new();
      const worksheet = XLSX.utils.aoa_to_sheet([table.headers, ...table.rows]);
      XLSX.utils.book_append_sheet(workbook, worksheet, panelTitle[activePanel].slice(0, 31));
      const output = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
      const blob = new Blob([output], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const href = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = href;
      anchor.download = `layout-${activePanel}_${fileStamp()}.xlsx`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      setTimeout(() => URL.revokeObjectURL(href), 2000);

      setNotice({
        type: 'ok',
        text: `Đã xuất ${table.rows.length} dòng của panel ${panelTitle[activePanel]}.`,
      });
    } catch (error) {
      console.error('Export Layout Tổng BTP failed:', error);
      setNotice({ type: 'error', text: 'Xuất Excel thất bại.' });
    } finally {
      setExporting(false);
    }
  };

  const handleSavePlan = async () => {
    let orders: PlanOrder[];
    try {
      orders = parsePlanPaste(planText);
    } catch (error) {
      setNotice({
        type: 'error',
        text: error instanceof Error ? error.message : 'Dữ liệu đơn kế hoạch không hợp lệ.',
      });
      return;
    }

    setSavingPlan(true);
    setNotice(null);
    try {
      const response = await authenticatedFetch(API_URL, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orders }),
      });
      const data = await response.json();
      if (!response.ok) {
        setNotice({ type: 'error', text: data.error || 'Không lưu được đơn kế hoạch.' });
        return;
      }
      setPlanText('');
      setNotice({ type: 'ok', text: `Đã thay thế đơn kế hoạch (${data.count} mã sản phẩm).` });
      await loadPanel(activePanel, search);
    } catch {
      setNotice({ type: 'error', text: 'Lỗi kết nối khi lưu đơn kế hoạch.' });
    } finally {
      setSavingPlan(false);
    }
  };

  const handleClearOrders = async () => {
    if (!clearingOrders) {
      setClearingOrders(true);
      return;
    }
    setNotice(null);
    try {
      const response = await authenticatedFetch(`${API_URL}?target=orders`, {
        method: 'DELETE',
      });
      const data = await response.json();
      if (!response.ok) {
        setNotice({ type: 'error', text: data.error || 'Không xóa được đơn kế hoạch.' });
        return;
      }
      setClearingOrders(false);
      setNotice({ type: 'ok', text: 'Đã xóa toàn bộ đơn kế hoạch.' });
      await loadPanel(activePanel, search);
    } catch {
      setNotice({ type: 'error', text: 'Lỗi kết nối khi xóa đơn kế hoạch.' });
    }
  };

  const panelTitle: Record<Panel, string> = {
    history: 'Lịch sử quét vào Layout',
    inventory: 'Tồn kho Layout Tổng BTP',
    bundles: 'Thống kê bộ theo tồn kho',
    orders: 'Đơn kế hoạch',
    total: 'Thống kê bộ · tồn kho + phiếu chưa sản xuất',
  };

  return (
    <View style={[styles.container, compact && styles.containerCompact]}>
      <View style={styles.pageHeader}>
        <View>
          <Text style={styles.title}>Layout Tổng BTP</Text>
          <Text style={styles.subtitle}>
            Quét phiếu chờ vào tồn kho, theo dõi bộ và kế hoạch sản xuất.
          </Text>
        </View>
        {loading ? <ActivityIndicator color="#2563eb" /> : null}
      </View>

      <View style={styles.scanCard}>
        <View style={styles.scanInputWrap}>
          <Text style={styles.fieldLabel}>Quét mã QR · máy quét gửi Enter để lưu</Text>
          <TextInput
            ref={scanInputRef}
            value={qrInput}
            onChangeText={setQrInput}
            onSubmitEditing={() => void handleScan()}
            placeholder="Quét QR từ phiếu chưa sản xuất rồi nhấn Enter"
            placeholderTextColor="#94a3b8"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            style={styles.scanInput}
          />
        </View>
        {scanning ? <ActivityIndicator color="#2563eb" /> : null}
      </View>

      {!permissions.scan ? (
        <Text style={styles.permissionHint}>Tài khoản chưa được cấp quyền quét vào Layout.</Text>
      ) : null}
      {notice ? (
        <Text style={[styles.notice, notice.type === 'error' && styles.noticeError]}>
          {notice.text}
        </Text>
      ) : null}

      <View style={styles.panelButtons}>
        {PANEL_OPTIONS.map((option) => (
          <Pressable
            key={option.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: activePanel === option.key }}
            onPress={() => {
              router.setParams({ panel: option.key, q: undefined });
              setConfirmingQr(null);
              setClearingOrders(false);
              setNotice(null);
            }}
            style={[
              styles.panelButton,
              activePanel === option.key && styles.panelButtonActive,
            ]}
          >
            <Text
              style={[
                styles.panelButtonText,
                activePanel === option.key && styles.panelButtonTextActive,
              ]}
            >
              {option.label}
            </Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.dataPanel}>
        <View style={styles.dataHeader}>
          <View style={styles.dataTitleWrap}>
            <Text style={styles.dataTitle}>{panelTitle[activePanel]}</Text>
            <Text style={styles.dataDescription}>
              {activePanel === 'history'
                ? 'Mỗi lần tải tối đa 50 dòng; tìm kiếm áp dụng trên toàn bộ lịch sử quét.'
                : activePanel === 'inventory'
                  ? 'Hiển thị toàn bộ dữ liệu trung gian trong tồn kho Layout.'
                  : activePanel === 'bundles' || activePanel === 'total'
                ? 'Số bộ là số lượng thấp nhất trong các mã dây của mỗi sản phẩm.'
                : activePanel === 'orders'
                  ? 'Dán hai cột Mã SP và Số lượng từ Excel; lưu sẽ thay thế toàn bộ danh sách cũ.'
                  : 'Danh sách được lọc ngay trên toàn bộ dữ liệu.'}
            </Text>
          </View>
          <TextInput
            value={search}
            onChangeText={(value) => router.setParams({ q: value || undefined })}
            placeholder="Tìm QR, mã dây hoặc mã sản phẩm..."
            placeholderTextColor="#94a3b8"
            style={styles.searchInput}
          />
          <View style={styles.panelActions}>
            <Pressable
              accessibilityRole="button"
              disabled={copying}
              onPress={() => void handleCopyPanel()}
              style={({ pressed }) => [
                styles.copyButton,
                copying && styles.buttonDisabled,
                pressed && styles.buttonPressed,
              ]}
            >
              <Text style={styles.copyButtonText}>{copying ? 'Đang copy...' : 'Copy bảng'}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={exporting}
              onPress={() => void handleExportPanel()}
              style={({ pressed }) => [
                styles.exportButton,
                exporting && styles.buttonDisabled,
                pressed && styles.buttonPressed,
              ]}
            >
              <Text style={styles.exportButtonText}>
                {exporting ? 'Đang xuất...' : 'Xuất Excel'}
              </Text>
            </Pressable>
          </View>
        </View>

        {activePanel === 'orders' && (
          <View style={styles.planEditor}>
            <TextInput
              value={planText}
              onChangeText={setPlanText}
              placeholder={'Dán từ Excel: Mã SP\tSố lượng\nVD: 00267782\t500'}
              placeholderTextColor="#94a3b8"
              multiline
              textAlignVertical="top"
              style={styles.planInput}
            />
            <View style={styles.planActions}>
              <Pressable
                accessibilityRole="button"
                disabled={!permissions.editOrders || savingPlan || !planText.trim()}
                onPress={() => void handleSavePlan()}
                style={({ pressed }) => [
                  styles.primaryButton,
                  (!permissions.editOrders || savingPlan || !planText.trim()) &&
                    styles.buttonDisabled,
                  pressed && styles.buttonPressed,
                ]}
              >
                <Text style={styles.primaryButtonText}>
                  {savingPlan ? 'Đang lưu...' : 'Lưu thay thế'}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={!permissions.delete}
                onPress={() => void handleClearOrders()}
                style={({ pressed }) => [
                  styles.clearButton,
                  !permissions.delete && styles.buttonDisabled,
                  pressed && styles.buttonPressed,
                ]}
              >
                <Text style={styles.clearButtonText}>
                  {clearingOrders ? 'Xác nhận xóa đơn' : 'Xóa đơn đã lưu'}
                </Text>
              </Pressable>
              {clearingOrders && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setClearingOrders(false)}
                  style={styles.cancelButton}
                >
                  <Text style={styles.cancelButtonText}>Hủy</Text>
                </Pressable>
              )}
            </View>
            {!permissions.editOrders ? (
              <Text style={styles.permissionHint}>Tài khoản chưa được cấp quyền lưu đơn kế hoạch.</Text>
            ) : null}
          </View>
        )}

        {activePanel === 'history' && (
          <FlatList
            data={historyRows}
            keyExtractor={(row) => row.qr_code}
            ListHeaderComponent={
              compact ? undefined : (
                <TableHeader
                  cells={[
                    { label: 'Mã QR', style: styles.qrColumn },
                    { label: 'Mã dây', style: styles.madayColumn },
                    { label: 'Số lượng', style: styles.quantityColumn },
                    { label: 'Thời gian', style: styles.timeColumn },
                    ...(permissions.delete ? [{ label: 'Thao tác', style: styles.actionColumn }] : []),
                  ]}
                />
              )
            }
            renderItem={({ item }) =>
              compact ? (
                <View style={styles.mobileDataCard}>
                  <Text style={styles.tableCellStrong}>{item.qr_code}</Text>
                  <Text style={styles.tableCell}>Mã dây: {item.maday} · SL: {formatQuantity(item.quantity)}</Text>
                  <Text style={styles.subtleText}>{item.scanned_at}</Text>
                  {permissions.delete && (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() =>
                        confirmingQr === item.qr_code
                          ? void handleDeleteHistory(item.qr_code)
                          : setConfirmingQr(item.qr_code)
                      }
                      style={styles.deleteButton}
                    >
                      <Text style={styles.deleteButtonText}>
                        {confirmingQr === item.qr_code ? 'Xác nhận xóa' : 'Xóa khỏi lịch sử'}
                      </Text>
                    </Pressable>
                  )}
                </View>
              ) : (
                <HistoryTableRow
                  row={item}
                  canDelete={permissions.delete}
                  confirming={confirmingQr === item.qr_code}
                  onRequestDelete={setConfirmingQr}
                  onDelete={handleDeleteHistory}
                  onCancel={() => setConfirmingQr(null)}
                />
              )
            }
            contentContainerStyle={styles.listContent}
            ListEmptyComponent={
              <Text style={styles.emptyText}>
                {loading ? 'Đang tải...' : 'Chưa có mã nào được quét vào Layout.'}
              </Text>
            }
            ListFooterComponent={
              historyHasMore ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={loadingMoreHistory}
                  onPress={() => void loadMoreHistory()}
                  style={({ pressed }) => [
                    styles.loadMoreButton,
                    pressed && styles.buttonPressed,
                    loadingMoreHistory && styles.buttonDisabled,
                  ]}
                >
                  {loadingMoreHistory ? (
                    <ActivityIndicator color="#2563eb" />
                  ) : (
                    <Text style={styles.loadMoreText}>Tải thêm lịch sử</Text>
                  )}
                </Pressable>
              ) : undefined
            }
          />
        )}

        {activePanel === 'inventory' && (
          <FlatList
            data={inventoryRows}
            keyExtractor={(row) => row.qr_code}
            ListHeaderComponent={
              compact ? undefined : (
                <TableHeader
                  cells={[
                    { label: 'Mã QR', style: styles.qrColumn },
                    { label: 'Mã dây', style: styles.madayColumn },
                    { label: 'Số lượng', style: styles.quantityColumn },
                    { label: 'Trạng thái', style: styles.statusColumn },
                    { label: 'Thời gian vào Layout', style: styles.timeColumn },
                  ]}
                />
              )
            }
            renderItem={({ item }) =>
              compact ? (
                <View style={styles.mobileDataCard}>
                  <Text style={styles.tableCellStrong}>{item.qr_code}</Text>
                  <Text style={styles.tableCell}>
                    {item.maday} · SL {formatQuantity(item.quantity)} · {item.status}
                  </Text>
                  <Text style={styles.subtleText}>{item.scanned_at}</Text>
                </View>
              ) : (
                <InventoryTableRow row={item} />
              )
            }
            contentContainerStyle={styles.listContent}
            ListEmptyComponent={
              <Text style={styles.emptyText}>
                {loading ? 'Đang tải...' : 'Tồn kho Layout đang trống.'}
              </Text>
            }
          />
        )}

        {activePanel === 'orders' && (
          <FlatList
            data={orderRows}
            keyExtractor={(row) => row.masp}
            ListHeaderComponent={
              compact ? undefined : (
                <TableHeader
                  cells={[
                    { label: 'Mã sản phẩm', style: styles.productColumn },
                    { label: 'Số lượng kế hoạch', style: styles.quantityColumn },
                    { label: 'Cập nhật', style: styles.timeColumn },
                  ]}
                />
              )
            }
            renderItem={({ item }) =>
              compact ? (
                <View style={styles.mobileDataCard}>
                  <Text style={styles.tableCellStrong}>{item.masp}</Text>
                  <Text style={styles.tableCell}>Số lượng: {formatQuantity(item.quantity)}</Text>
                </View>
              ) : (
                <OrderTableRow row={item} />
              )
            }
            contentContainerStyle={styles.listContent}
            ListEmptyComponent={
              <Text style={styles.emptyText}>
                {loading ? 'Đang tải...' : 'Chưa có đơn kế hoạch phù hợp.'}
              </Text>
            }
          />
        )}

        {(activePanel === 'bundles' || activePanel === 'total') && (
          <FlatList
            data={bundleRows}
            keyExtractor={(row) => row.masp}
            renderItem={({ item }) => <BundleTableRow row={item} />}
            contentContainerStyle={styles.bundleListContent}
            ListEmptyComponent={
              <Text style={styles.emptyText}>
                {loading
                  ? 'Đang tải...'
                  : 'Không có sản phẩm nào đang có tồn theo các mã dây trong Sublist.'}
              </Text>
            }
          />
        )}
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
    padding: 12,
    gap: 10,
  },
  pageHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  title: {
    color: '#0f172a',
    fontSize: 22,
    fontWeight: '700',
  },
  subtitle: {
    marginTop: 3,
    color: '#64748b',
    fontSize: 12,
  },
  scanCard: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: '#dbeafe',
    borderRadius: 12,
    backgroundColor: '#ffffff',
  },
  scanInputWrap: {
    flex: 1,
    gap: 5,
  },
  fieldLabel: {
    color: '#334155',
    fontSize: 12,
    fontWeight: '700',
  },
  scanInput: {
    minHeight: 44,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#93c5fd',
    borderRadius: 8,
    backgroundColor: '#f8fbff',
    color: '#0f172a',
    fontSize: 14,
  },
  buttonDisabled: {
    opacity: 0.45,
  },
  buttonPressed: {
    opacity: 0.72,
  },
  permissionHint: {
    color: '#64748b',
    fontSize: 11,
  },
  notice: {
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderRadius: 8,
    color: '#166534',
    backgroundColor: '#dcfce7',
    fontSize: 12,
    fontWeight: '600',
  },
  noticeError: {
    color: '#991b1b',
    backgroundColor: '#fee2e2',
  },
  panelButtons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  panelButton: {
    minHeight: 38,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 9,
    backgroundColor: '#ffffff',
  },
  panelButtonActive: {
    borderColor: '#2563eb',
    backgroundColor: '#eff6ff',
  },
  panelButtonText: {
    color: '#475569',
    fontSize: 12,
    fontWeight: '600',
  },
  panelButtonTextActive: {
    color: '#1d4ed8',
    fontWeight: '700',
  },
  dataPanel: {
    flex: 1,
    minHeight: 0,
    gap: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 12,
    backgroundColor: '#ffffff',
  },
  dataHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  dataTitleWrap: {
    flex: 1,
    minWidth: 200,
    gap: 3,
  },
  dataTitle: {
    color: '#0f172a',
    fontSize: 15,
    fontWeight: '700',
  },
  dataDescription: {
    color: '#64748b',
    fontSize: 11,
  },
  searchInput: {
    flexGrow: 1,
    flexBasis: 240,
    minHeight: 38,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    color: '#0f172a',
    backgroundColor: '#ffffff',
    fontSize: 12,
  },
  panelActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  copyButton: {
    minHeight: 38,
    justifyContent: 'center',
    paddingHorizontal: 11,
    borderWidth: 1,
    borderColor: '#bfdbfe',
    borderRadius: 8,
    backgroundColor: '#eff6ff',
  },
  copyButtonText: {
    color: '#1d4ed8',
    fontSize: 11,
    fontWeight: '700',
  },
  exportButton: {
    minHeight: 38,
    justifyContent: 'center',
    paddingHorizontal: 11,
    borderWidth: 1,
    borderColor: '#bbf7d0',
    borderRadius: 8,
    backgroundColor: '#f0fdf4',
  },
  exportButtonText: {
    color: '#15803d',
    fontSize: 11,
    fontWeight: '700',
  },
  planEditor: {
    gap: 8,
  },
  planInput: {
    minHeight: 100,
    padding: 10,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    color: '#0f172a',
    backgroundColor: '#ffffff',
    fontSize: 12,
  },
  planActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  primaryButton: {
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: 8,
    backgroundColor: '#2563eb',
  },
  primaryButtonText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '700',
  },
  clearButton: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#fecdd3',
    borderRadius: 8,
    backgroundColor: '#fff1f2',
  },
  clearButtonText: {
    color: '#be123c',
    fontSize: 12,
    fontWeight: '700',
  },
  cancelButton: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  cancelButtonText: {
    color: '#64748b',
    fontSize: 12,
    fontWeight: '600',
  },
  tableHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#cbd5e1',
    backgroundColor: '#f8fafc',
  },
  tableHeading: {
    color: '#475569',
    fontSize: 10,
    fontWeight: '700',
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 42,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  tableCell: {
    color: '#334155',
    fontSize: 11,
  },
  tableCellStrong: {
    color: '#0f172a',
    fontSize: 11,
    fontWeight: '700',
  },
  qrColumn: {
    flex: 2,
    minWidth: 0,
  },
  madayColumn: {
    flex: 1.15,
    minWidth: 0,
  },
  quantityColumn: {
    flex: 0.75,
    minWidth: 0,
  },
  statusColumn: {
    flex: 1,
    minWidth: 0,
  },
  timeColumn: {
    flex: 1.5,
    minWidth: 0,
  },
  productColumn: {
    flex: 2,
    minWidth: 0,
  },
  statusWaiting: {
    color: '#b45309',
  },
  statusDone: {
    color: '#15803d',
  },
  actionColumn: {
    width: 170,
    flexShrink: 0,
  },
  confirmActions: {
    flexDirection: 'row',
    gap: 5,
  },
  confirmButton: {
    minHeight: 30,
    justifyContent: 'center',
    paddingHorizontal: 8,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 6,
    backgroundColor: '#ffffff',
  },
  confirmDeleteButton: {
    borderColor: '#ef4444',
    backgroundColor: '#fee2e2',
  },
  confirmDeleteText: {
    color: '#b91c1c',
    fontSize: 10,
    fontWeight: '700',
  },
  cancelText: {
    color: '#475569',
    fontSize: 10,
    fontWeight: '600',
  },
  deleteButton: {
    alignSelf: 'flex-start',
    minHeight: 30,
    justifyContent: 'center',
    paddingHorizontal: 10,
    borderRadius: 7,
    backgroundColor: '#fee2e2',
  },
  deleteButtonText: {
    color: '#b91c1c',
    fontSize: 10,
    fontWeight: '700',
  },
  listContent: {
    paddingBottom: 10,
  },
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
  loadMoreText: {
    color: '#1d4ed8',
    fontSize: 12,
    fontWeight: '700',
  },
  emptyText: {
    padding: 24,
    color: '#64748b',
    textAlign: 'center',
    fontSize: 12,
  },
  mobileDataCard: {
    gap: 5,
    padding: 11,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  subtleText: {
    color: '#64748b',
    fontSize: 10,
  },
  bundleListContent: {
    gap: 8,
    paddingBottom: 12,
  },
  bundleCard: {
    gap: 9,
    padding: 11,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 9,
    backgroundColor: '#ffffff',
  },
  bundleHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  bundleProduct: {
    flex: 1,
    gap: 3,
  },
  bundleSummary: {
    alignItems: 'flex-end',
    gap: 4,
  },
  bundleCount: {
    color: '#0f766e',
    fontSize: 14,
    fontWeight: '800',
  },
  orderBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    fontSize: 10,
    fontWeight: '700',
  },
  hasOrderBadge: {
    color: '#166534',
    backgroundColor: '#dcfce7',
  },
  noOrderBadge: {
    color: '#64748b',
    backgroundColor: '#f1f5f9',
  },
  madayList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  madayChip: {
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 7,
    backgroundColor: '#f1f5f9',
  },
  madayChipCode: {
    maxWidth: 180,
    color: '#475569',
    fontSize: 10,
  },
  madayChipQuantity: {
    color: '#0f172a',
    fontSize: 10,
    fontWeight: '700',
  },
});

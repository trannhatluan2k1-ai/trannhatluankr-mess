import { authenticatedFetch } from '@/lib/authenticated-fetch';
import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams, useRouter } from 'expo-router';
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
import type { StyleProp, TextStyle } from 'react-native';

type Panel =
  | 'history'
  | 'inventory'
  | 'bundles'
  | 'orders'
  | 'total'
  | 'hq'
  | 'unplanned'
  | 'defective';
type InventoryRow = {
  qr_code: string;
  maday: string;
  quantity: number;
  status: string;
  location: string;
  scanned_at: string;
};
type HistoryRow = {
  id: number;
  qr_code: string;
  maday: string;
  quantity: number;
  status: string;
  scanned_at: string;
  canDelete: boolean;
};
type OrderRow = { masp: string; quantity: number; updated_at: string };
type BundleComponent = {
  maday: string;
  quantity: number;
  completedQuantity?: number;
  incompleteQuantity?: number;
  defectiveQuantity?: number;
};
type BundleRow = {
  masp: string;
  tensanpham: string;
  madays: BundleComponent[];
  bundleCount: number;
  orderQuantity: number | null;
};
type Permissions = {
  scanLayout: boolean;
  deleteHistory: boolean;
  scanHq: boolean;
  scanHqComplete: boolean;
  deleteHq: boolean;
  moveUnplannedIn: boolean;
  moveUnplannedOut: boolean;
  deleteUnplanned: boolean;
  moveDefectiveIn: boolean;
  moveDefectiveOut: boolean;
  deleteDefective: boolean;
  editOrders: boolean;
  deleteOrders: boolean;
};
type PlanOrder = { masp: string; quantity: number };
type Notice = { type: 'ok' | 'error'; text: string };
type PanelFilters = Record<string, string>;
type PanelTotals = { rows: number; quantity: number };
type PageCursor = { scannedAt: string; qrCode: string } | { masp: string };

const EMPTY_TOTALS: PanelTotals = { rows: 0, quantity: 0 };
const PANEL_FILTER_FIELDS: Record<
  Panel,
  { key: string; label: string; placeholder: string; type?: 'order-status' }[]
> = {
  history: [
    { key: 'qr_code', label: 'Mã QR', placeholder: 'Lọc mã QR' },
    { key: 'maday', label: 'Mã dây', placeholder: 'Lọc mã dây' },
    { key: 'quantity', label: 'Số lượng', placeholder: 'Lọc số lượng' },
    { key: 'status', label: 'Trạng thái', placeholder: 'Lọc trạng thái' },
    { key: 'scanned_at', label: 'Thời gian', placeholder: 'Lọc thời gian' },
  ],
  inventory: [
    { key: 'qr_code', label: 'Mã QR', placeholder: 'Lọc mã QR' },
    { key: 'maday', label: 'Mã dây', placeholder: 'Lọc mã dây' },
    { key: 'quantity', label: 'Số lượng', placeholder: 'Lọc số lượng' },
    { key: 'status', label: 'Trạng thái', placeholder: 'Lọc trạng thái' },
    { key: 'location', label: 'Vị trí', placeholder: 'Lọc vị trí' },
    { key: 'scanned_at', label: 'Thời gian', placeholder: 'Lọc thời gian' },
  ],
  bundles: [
    { key: 'masp', label: 'Mã sản phẩm', placeholder: 'Lọc mã sản phẩm' },
    { key: 'maday', label: 'Mã dây', placeholder: 'Lọc mã dây' },
    { key: 'has_order', label: 'Đơn kế hoạch', placeholder: '', type: 'order-status' },
  ],
  orders: [
    { key: 'masp', label: 'Mã sản phẩm', placeholder: 'Lọc mã sản phẩm' },
    { key: 'quantity', label: 'Số lượng', placeholder: 'Lọc số lượng' },
    { key: 'updated_at', label: 'Ngày cập nhật', placeholder: 'Lọc ngày cập nhật' },
  ],
  total: [
    { key: 'masp', label: 'Mã sản phẩm', placeholder: 'Lọc mã sản phẩm' },
    { key: 'maday', label: 'Mã dây', placeholder: 'Lọc mã dây' },
    { key: 'has_order', label: 'Đơn kế hoạch', placeholder: '', type: 'order-status' },
  ],
  hq: [
    { key: 'qr_code', label: 'Mã QR', placeholder: 'Lọc mã QR' },
    { key: 'maday', label: 'Mã dây', placeholder: 'Lọc mã dây' },
    { key: 'quantity', label: 'Số lượng', placeholder: 'Lọc số lượng' },
    { key: 'status', label: 'Trạng thái', placeholder: 'Lọc trạng thái' },
    { key: 'scanned_at', label: 'Thời gian', placeholder: 'Lọc thời gian' },
  ],
  unplanned: [
    { key: 'qr_code', label: 'Mã QR', placeholder: 'Lọc mã QR' },
    { key: 'maday', label: 'Mã dây', placeholder: 'Lọc mã dây' },
    { key: 'quantity', label: 'Số lượng', placeholder: 'Lọc số lượng' },
    { key: 'status', label: 'Trạng thái', placeholder: 'Lọc trạng thái' },
    { key: 'scanned_at', label: 'Thời gian', placeholder: 'Lọc thời gian' },
  ],
  defective: [
    { key: 'qr_code', label: 'Mã QR', placeholder: 'Lọc mã QR' },
    { key: 'maday', label: 'Mã dây', placeholder: 'Lọc mã dây' },
    { key: 'quantity', label: 'Số lượng', placeholder: 'Lọc số lượng' },
    { key: 'status', label: 'Trạng thái', placeholder: 'Lọc trạng thái' },
    { key: 'scanned_at', label: 'Thời gian', placeholder: 'Lọc thời gian' },
  ],
};

function createInitialFilters(): Record<Panel, PanelFilters> {
  return {
    history: {},
    inventory: {},
    bundles: {},
    orders: {},
    total: {},
    hq: {},
    unplanned: {},
    defective: {},
  };
}

const API_URL = '/api/san-xuat-cat-ep/layout-tong-btp';
const PANEL_OPTIONS: { key: Panel; label: string }[] = [
  { key: 'history', label: 'Lịch sử quét' },
  { key: 'inventory', label: 'Tồn kho' },
  { key: 'bundles', label: 'Thống kê bộ' },
  { key: 'orders', label: 'Đơn kế hoạch' },
  { key: 'total', label: 'Tồn + phiếu chờ' },
  { key: 'hq', label: 'BTP HQ' },
  { key: 'unplanned', label: 'Không có kế hoạch' },
  { key: 'defective', label: 'Sản phẩm lỗi' },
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
  bundleRows: BundleRow[],
  hqRows: InventoryRow[]
): TableData {
  if (panel === 'history') {
    return {
      headers: ['STT', 'Mã QR', 'Mã dây', 'Số lượng', 'Trạng thái', 'Thời gian quét'],
      rows: historyRows.map((row, index) => [
        index + 1,
        cell(row.qr_code),
        cell(row.maday),
        row.quantity,
        cell(row.status),
        cell(row.scanned_at),
      ]),
    };
  }
  if (panel === 'inventory' || panel === 'unplanned' || panel === 'defective') {
    return {
      headers: ['STT', 'Mã QR', 'Mã dây', 'Số lượng', 'Trạng thái', 'Vị trí', 'Thời gian vào Layout'],
      rows: inventoryRows.map((row, index) => [
        index + 1,
        cell(row.qr_code),
        cell(row.maday),
        row.quantity,
        cell(row.status),
        cell(row.location),
        cell(row.scanned_at),
      ]),
    };
  }
  if (panel === 'hq') {
    return {
      headers: ['STT', 'Mã QR', 'Mã dây', 'Số lượng', 'Trạng thái', 'Vị trí', 'Thời gian thêm'],
      rows: hqRows.map((row, index) => [
        index + 1,
        cell(row.qr_code),
        cell(row.maday),
        row.quantity,
        cell(row.status),
        'BTP HQ',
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
      'Đã hoàn thành',
      'Chưa hoàn thành',
      'Sản phẩm lỗi',
      'Tổng tồn',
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
        item.completedQuantity || 0,
        item.incompleteQuantity || 0,
        item.defectiveQuantity || 0,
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
  showActionColumn,
  confirming,
  onRequestDelete,
  onDelete,
  onCancel,
}: {
  row: HistoryRow;
  canDelete: boolean;
  showActionColumn: boolean;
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
      <Text
        numberOfLines={1}
        style={[
          styles.tableCell,
          styles.statusColumn,
          row.status === 'Hoàn thành' ? styles.statusDone : styles.statusWaiting,
        ]}
      >
        {row.status}
      </Text>
      <Text numberOfLines={1} style={[styles.tableCell, styles.timeColumn]}>
        {row.scanned_at}
      </Text>
      {showActionColumn && (
        <View style={styles.actionColumn}>
          {canDelete && (confirming ? (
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
          ))}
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
          row.status === 'Hoàn thành' || row.status === 'Hoàn thành gia công Grommet'
            ? styles.statusDone
            : styles.statusWaiting,
        ]}
      >
        {row.status}
      </Text>
      <Text numberOfLines={1} style={[styles.tableCell, styles.statusColumn]}>
        {row.location}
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

const BundleTableRow = React.memo(function BundleTableRow({
  row,
  onSelect,
}: {
  row: BundleRow;
  onSelect: (row: BundleRow) => void;
}) {
  return (
    <View style={styles.bundleCard}>
      <Pressable
        accessibilityRole="button"
        onPress={() => onSelect(row)}
        style={styles.bundleHeader}
      >
        <View style={styles.bundleProduct}>
          <Text numberOfLines={1} style={styles.tableCellStrong}>
            {row.masp}
          </Text>
          {row.tensanpham ? (
            <Text numberOfLines={1} style={styles.subtleText}>
              {row.tensanpham} · Nhấn để xem chi tiết
            </Text>
          ) : (
            <Text style={styles.subtleText}>Nhấn để xem chi tiết</Text>
          )}
          <View style={styles.bundleWireSummary}>
            {row.madays.map((item) => {
              const isEmpty = item.quantity === 0;
              return (
                <View
                  key={item.maday}
                  style={[styles.bundleWireChip, isEmpty && styles.bundleWireChipEmpty]}
                >
                  <Text
                    numberOfLines={1}
                    style={[styles.bundleWireCode, isEmpty && styles.bundleWireTextEmpty]}
                  >
                    {item.maday}
                  </Text>
                  <Text style={[styles.bundleWireCount, isEmpty && styles.bundleWireTextEmpty]}>
                    {formatQuantity(item.quantity)}
                  </Text>
                </View>
              );
            })}
          </View>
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
      </Pressable>
    </View>
  );
});

const BundleComponentRow = React.memo(function BundleComponentRow({
  item,
}: {
  item: BundleComponent;
}) {
  const completedQuantity = item.completedQuantity || 0;
  const incompleteQuantity = item.incompleteQuantity || 0;
  const defectiveQuantity = item.defectiveQuantity || 0;
  return (
    <View style={styles.bundleDetailRow}>
      <Text numberOfLines={1} style={[styles.bundleDetailCell, styles.bundleDetailCode]}>
        {item.maday}
      </Text>
      <View style={styles.bundleDetailValueCell}>
        <Text
          style={[
            styles.bundleDoneValue,
            completedQuantity > 0 && styles.bundleDoneValuePositive,
          ]}
        >
          {formatQuantity(completedQuantity)}
        </Text>
      </View>
      <View style={styles.bundleDetailValueCell}>
        <Text
          style={[
            styles.bundlePendingValue,
            incompleteQuantity > 0 && styles.bundlePendingValuePositive,
          ]}
        >
          {formatQuantity(incompleteQuantity)}
        </Text>
      </View>
      <View style={styles.bundleDetailValueCell}>
        <Text
          style={[
            styles.bundleErrorValue,
            defectiveQuantity > 0 && styles.bundleErrorValuePositive,
          ]}
        >
          {formatQuantity(defectiveQuantity)}
        </Text>
      </View>
    </View>
  );
});

function renderBundleComponent({ item }: { item: BundleComponent }) {
  return <BundleComponentRow item={item} />;
}

function bundleComponentKeyExtractor(item: BundleComponent) {
  return item.maday;
}

function bundleRowKeyExtractor(item: BundleRow) {
  return item.masp;
}

export default function LayoutTongBtpScreen() {
  const { width } = useWindowDimensions();
  const compact = Platform.OS !== 'web' || width < 760;
  const { panel: requestedPanel } = useLocalSearchParams<{
    panel?: string | string[];
  }>();
  const router = useRouter();
  const panelParam = Array.isArray(requestedPanel) ? requestedPanel[0] : requestedPanel;
  const activePanel = PANEL_OPTIONS.find((option) => option.key === panelParam)?.key ?? 'history';
  const scanTarget: Record<string, string> = {
    history: 'layout',
    unplanned: 'unplanned',
    defective: 'defective',
  };
  const scanInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const requestId = useRef(0);
  const bundleDetailRequestId = useRef(0);
  const historyRowsRef = useRef<HistoryRow[]>([]);

  const [scanInputs, setScanInputs] = useState<Record<string, string>>({});
  const [hqScanMode, setHqScanMode] = useState<'pending' | 'complete'>('pending');
  const [planText, setPlanText] = useState('');
  const [historyRows, setHistoryRows] = useState<HistoryRow[]>([]);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [panelHasMore, setPanelHasMore] = useState<Partial<Record<Panel, boolean>>>({});
  const [panelCursors, setPanelCursors] = useState<Partial<Record<Panel, PageCursor>>>({});
  const [inventoryRows, setInventoryRows] = useState<InventoryRow[]>([]);
  const [hqRows, setHqRows] = useState<InventoryRow[]>([]);
  const [unplannedRows, setUnplannedRows] = useState<InventoryRow[]>([]);
  const [defectiveRows, setDefectiveRows] = useState<InventoryRow[]>([]);
  const [bundleRows, setBundleRows] = useState<BundleRow[]>([]);
  const [bundleRowsPanel, setBundleRowsPanel] = useState<Panel | null>(null);
  const [bundleRowsQuery, setBundleRowsQuery] = useState('');
  const [orderRows, setOrderRows] = useState<OrderRow[]>([]);
  const [filters, setFilters] = useState<Record<Panel, PanelFilters>>(createInitialFilters);
  const [totals, setTotals] = useState<PanelTotals>(EMPTY_TOTALS);
  const [totalsPanel, setTotalsPanel] = useState<Panel | null>(null);
  const [totalsFilterSignature, setTotalsFilterSignature] = useState('');
  const [loadedPanel, setLoadedPanel] = useState<Panel | null>(null);
  const [loadedFilterSignature, setLoadedFilterSignature] = useState('');
  const [permissions, setPermissions] = useState<Permissions>({
    scanLayout: false,
    deleteHistory: false,
    scanHq: false,
    scanHqComplete: false,
    deleteHq: false,
    moveUnplannedIn: false,
    moveUnplannedOut: false,
    deleteUnplanned: false,
    moveDefectiveIn: false,
    moveDefectiveOut: false,
    deleteDefective: false,
    editOrders: false,
    deleteOrders: false,
  });
  const [loading, setLoading] = useState(true);
  const [loadingMoreHistory, setLoadingMoreHistory] = useState(false);
  const [loadingMorePanel, setLoadingMorePanel] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [savingPlan, setSavingPlan] = useState(false);
  const [copying, setCopying] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [clearingOrders, setClearingOrders] = useState(false);
  const [confirmingQr, setConfirmingQr] = useState<string | null>(null);
  const [confirmingHqQr, setConfirmingHqQr] = useState<string | null>(null);
  const [selectedBundle, setSelectedBundle] = useState<BundleRow | null>(null);
  const [bundleDetail, setBundleDetail] = useState<BundleRow | null>(null);
  const [bundleDetailLoading, setBundleDetailLoading] = useState(false);
  const [bundleDetailError, setBundleDetailError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const activeFilters = filters[activePanel];
  const filterSignature = JSON.stringify(activeFilters);
  const canScanActivePanel =
    activePanel === 'history'
      ? permissions.scanLayout || permissions.moveUnplannedOut || permissions.moveDefectiveOut
      : activePanel === 'hq'
        ? hqScanMode === 'complete'
          ? permissions.scanHqComplete
          : permissions.scanHq
        : activePanel === 'unplanned'
          ? permissions.moveUnplannedIn
          : activePanel === 'defective'
            ? permissions.moveDefectiveIn
            : false;
  const loadPanel = useCallback(async (
    panel: Panel,
    panelFilters: PanelFilters,
    appendPage = false,
    pageCursor?: PageCursor
  ) => {
    const id = ++requestId.current;
    setLoading(true);
    setTotals(EMPTY_TOTALS);
    if (!appendPage) {
      setPanelHasMore((current) => ({ ...current, [panel]: false }));
      setPanelCursors((current) => {
        const next = { ...current };
        delete next[panel];
        return next;
      });
    }
    if (!appendPage && (panel === 'bundles' || panel === 'total')) {
      setBundleRows([]);
      setBundleRowsPanel(panel);
      setBundleRowsQuery(JSON.stringify(panelFilters));
    }
    try {
      const params = new URLSearchParams({ view: panel });
      Object.entries(panelFilters).forEach(([key, value]) => {
        if (value.trim()) params.set(key, value.trim());
      });
      if (panel === 'history' && appendPage) {
        const cursor = historyRowsRef.current[historyRowsRef.current.length - 1]?.id;
        if (cursor === undefined) return;
        params.set('before', String(cursor));
      }
      if (appendPage && panel !== 'history') {
        const cursor = pageCursor;
        if (cursor && 'masp' in cursor) {
          params.set('cursor_masp', cursor.masp);
        } else if (cursor) {
          params.set('cursor_time', cursor.scannedAt);
          params.set('cursor_qr', cursor.qrCode);
        }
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
      setTotals(data.totals || EMPTY_TOTALS);
      setTotalsPanel(panel);
      setTotalsFilterSignature(JSON.stringify(panelFilters));
      if (panel === 'history') {
        const nextRows: HistoryRow[] = Array.isArray(data.rows) ? data.rows : [];
        const rows = appendPage ? [...historyRowsRef.current, ...nextRows] : nextRows;
        historyRowsRef.current = rows;
        setHistoryRows(rows);
        setHistoryHasMore(Boolean(data.historyHasMore));
      }
      if (
        panel !== 'history' &&
        ['inventory', 'hq', 'unplanned', 'defective', 'orders', 'bundles', 'total'].includes(panel)
      ) {
        setPanelHasMore((current) => ({ ...current, [panel]: Boolean(data.hasMore) }));
        setPanelCursors((current) => ({
          ...current,
          [panel]: data.nextCursor || undefined,
        }));
      }
      if (panel === 'inventory') {
        const rows = Array.isArray(data.rows) ? data.rows : [];
        setInventoryRows((current) => (appendPage ? [...current, ...rows] : rows));
      }
      if (panel === 'hq') {
        const rows = Array.isArray(data.rows) ? data.rows : [];
        setHqRows((current) => (appendPage ? [...current, ...rows] : rows));
      }
      if (panel === 'unplanned') {
        const rows = Array.isArray(data.rows) ? data.rows : [];
        setUnplannedRows((current) => (appendPage ? [...current, ...rows] : rows));
      }
      if (panel === 'defective') {
        const rows = Array.isArray(data.rows) ? data.rows : [];
        setDefectiveRows((current) => (appendPage ? [...current, ...rows] : rows));
      }
      if (panel === 'orders') {
        const rows = Array.isArray(data.rows) ? data.rows : [];
        setOrderRows((current) => (appendPage ? [...current, ...rows] : rows));
      }
      if (panel === 'bundles' || panel === 'total') {
        const rows = Array.isArray(data.rows) ? data.rows : [];
        setBundleRows((current) => (appendPage ? [...current, ...rows] : rows));
        setBundleRowsPanel(panel);
        setBundleRowsQuery(JSON.stringify(panelFilters));
      }
      setLoadedPanel(panel);
      setLoadedFilterSignature(JSON.stringify(panelFilters));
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
      void loadPanel(activePanel, activeFilters);
    }, 200);
    return () => {
      clearTimeout(timer);
      requestId.current += 1;
    };
  }, [activePanel, activeFilters, loadPanel]);

  useEffect(() => {
    requestAnimationFrame(() => scanInputRef.current?.focus());
  }, []);

  const dataIsCurrent =
    loadedPanel === activePanel && loadedFilterSignature === filterSignature;
  const currentHistoryRows = dataIsCurrent ? historyRows : [];
  const hasDeletableHistory = currentHistoryRows.some((row) => row.canDelete);
  const currentInventoryRows =
    dataIsCurrent && activePanel === 'inventory' ? inventoryRows : [];
  const currentHqRows = dataIsCurrent && activePanel === 'hq' ? hqRows : [];
  const currentUnplannedRows = dataIsCurrent && activePanel === 'unplanned' ? unplannedRows : [];
  const currentDefectiveRows = dataIsCurrent && activePanel === 'defective' ? defectiveRows : [];
  const currentOrderRows = dataIsCurrent && activePanel === 'orders' ? orderRows : [];
  const bundleRowsAreCurrent =
    dataIsCurrent && bundleRowsPanel === activePanel && bundleRowsQuery === filterSignature;
  const currentBundleRows = bundleRowsAreCurrent ? bundleRows : [];
  const currentTotals =
    totalsPanel === activePanel && totalsFilterSignature === filterSignature
      ? totals
      : EMPTY_TOTALS;

  const closeBundleDetails = useCallback(() => {
    bundleDetailRequestId.current += 1;
    setSelectedBundle(null);
    setBundleDetail(null);
    setBundleDetailLoading(false);
    setBundleDetailError(null);
  }, []);

  const openBundleDetails = useCallback(
    async (row: BundleRow) => {
      const request = ++bundleDetailRequestId.current;
      setSelectedBundle(row);
      setBundleDetail(null);
      setBundleDetailError(null);
      setBundleDetailLoading(true);
      try {
        const params = new URLSearchParams({
          view: activePanel,
          detail_masp: row.masp,
        });
        const response = await authenticatedFetch(`${API_URL}?${params.toString()}`, {
          cache: 'no-store',
        });
        const data = await response.json();
        if (request !== bundleDetailRequestId.current) return;
        if (!response.ok) {
          setBundleDetailError(data.error || 'Không tải được chi tiết mã sản phẩm.');
          return;
        }
        setBundleDetail(data.row || null);
      } catch {
        if (request === bundleDetailRequestId.current) {
          setBundleDetailError('Lỗi kết nối khi tải chi tiết mã sản phẩm.');
        }
      } finally {
        if (request === bundleDetailRequestId.current) setBundleDetailLoading(false);
      }
    },
    [activePanel]
  );

  const renderBundleRow = useCallback(
    ({ item }: { item: BundleRow }) => (
      <BundleTableRow row={item} onSelect={openBundleDetails} />
    ),
    [openBundleDetails]
  );

  const loadMoreHistory = async () => {
    if (!historyHasMore || loadingMoreHistory) return;
    setLoadingMoreHistory(true);
    try {
      await loadPanel('history', filters.history, true);
    } finally {
      setLoadingMoreHistory(false);
    }
  };

  const loadMorePanel = async () => {
    if (!panelHasMore[activePanel] || loadingMorePanel) return;
    setLoadingMorePanel(true);
    try {
      await loadPanel(activePanel, filters[activePanel], true, panelCursors[activePanel]);
    } finally {
      setLoadingMorePanel(false);
    }
  };

  const handleScan = async () => {
    const qrCode = (scanInputs[activePanel] || '').trim();
    if (!qrCode || scanning) return;
    if (!canScanActivePanel) {
      setNotice({ type: 'error', text: 'Tài khoản chưa được cấp quyền cho thao tác quét tại mục này.' });
      return;
    }
    const target =
      activePanel === 'hq'
        ? hqScanMode === 'complete'
          ? 'hq_complete'
          : 'hq'
        : scanTarget[activePanel];
    if (!target) return;
    setScanInputs((previous) => ({ ...previous, [activePanel]: '' }));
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
        setNotice({ type: 'error', text: data.error || 'Không thể xử lý mã quét.' });
        return;
      }
      setNotice({
        type: 'ok',
        text: data.moved
          ? `Đã chuyển ${data.qr_code} đến ${data.location}.`
          : `Đã thêm ${data.qr_code} · ${formatQuantity(Number(data.quantity))} · ${data.location || data.status}.`,
      });
      await loadPanel(activePanel, filters[activePanel]);
    } catch {
      setNotice({ type: 'error', text: 'Lỗi kết nối khi xử lý mã quét.' });
    } finally {
      setScanning(false);
      requestAnimationFrame(() => scanInputRef.current?.focus());
    }
  };

  const handleDeleteHistory = async (qrCode: string) => {
    if (!permissions.deleteHistory) {
      setNotice({ type: 'error', text: 'Tài khoản chưa được cấp quyền xóa lịch sử quét Layout.' });
      return;
    }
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
      await loadPanel(activePanel, filters[activePanel]);
    } catch {
      setNotice({ type: 'error', text: 'Lỗi kết nối khi xóa lịch sử quét.' });
    }
  };

  const handleDeleteHq = async (qrCode: string) => {
    if (!permissions.deleteHq) {
      setNotice({ type: 'error', text: 'Tài khoản chưa được cấp quyền xóa mã BTP HQ.' });
      return;
    }
    if (confirmingHqQr !== qrCode) {
      setConfirmingHqQr(qrCode);
      return;
    }
    try {
      const response = await authenticatedFetch(
        `${API_URL}?target=hq&qr_code=${encodeURIComponent(qrCode)}`,
        { method: 'DELETE' }
      );
      const data = await response.json();
      if (!response.ok) {
        setNotice({ type: 'error', text: data.error || 'Không thể xóa mã khỏi BTP HQ.' });
        return;
      }
      setConfirmingHqQr(null);
      setNotice({ type: 'ok', text: `Đã xóa ${qrCode} khỏi BTP HQ.` });
      await loadPanel(activePanel, filters[activePanel]);
    } catch {
      setNotice({ type: 'error', text: 'Lỗi kết nối khi xóa mã BTP HQ.' });
    }
  };

  const handleCopyPanel = async () => {
    setCopying(true);
    setNotice(null);
    try {
      let copyBundleRows = currentBundleRows;
      if (activePanel === 'bundles' || activePanel === 'total') {
        const params = new URLSearchParams({ view: activePanel, include_details: '1' });
        params.set('all', '1');
        Object.entries(filters[activePanel]).forEach(([key, value]) => {
          if (value.trim()) params.set(key, value.trim());
        });
        const response = await authenticatedFetch(`${API_URL}?${params.toString()}`, {
          cache: 'no-store',
        });
        const data = await response.json();
        if (!response.ok) {
          setNotice({ type: 'error', text: data.error || 'Không tải được dữ liệu để copy.' });
          return;
        }
        copyBundleRows = Array.isArray(data.rows) ? data.rows : [];
      }

      const rowsForPanel =
        activePanel === 'inventory'
          ? currentInventoryRows
          : activePanel === 'hq'
            ? currentHqRows
            : activePanel === 'unplanned'
              ? currentUnplannedRows
              : activePanel === 'defective'
                ? currentDefectiveRows
                : [];
      const table = getPanelTableData(
        activePanel,
        currentHistoryRows,
        rowsForPanel,
        currentOrderRows,
        copyBundleRows,
        currentHqRows
      );
      if (table.rows.length === 0) {
        setNotice({ type: 'error', text: 'Panel hiện tại không có dữ liệu để copy.' });
        return;
      }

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
    } catch (error) {
      console.error('Copy Layout Tổng BTP failed:', error);
      setNotice({ type: 'error', text: 'Copy dữ liệu thất bại.' });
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
      let exportHistoryRows = currentHistoryRows;
      let exportOrderRows = currentOrderRows;
      let exportBundleRows = currentBundleRows;
      let exportInventoryRows =
        activePanel === 'inventory'
          ? currentInventoryRows
          : activePanel === 'hq'
            ? currentHqRows
            : activePanel === 'unplanned'
              ? currentUnplannedRows
              : activePanel === 'defective'
                ? currentDefectiveRows
                : [];
      if (activePanel === 'history') {
        const params = new URLSearchParams({ view: 'history', all: '1' });
        Object.entries(filters.history).forEach(([key, value]) => {
          if (value.trim()) params.set(key, value.trim());
        });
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
      if (activePanel !== 'history') {
        const params = new URLSearchParams({ view: activePanel });
        if (activePanel === 'bundles' || activePanel === 'total') {
          params.set('include_details', '1');
        }
        params.set('all', '1');
        Object.entries(filters[activePanel]).forEach(([key, value]) => {
          if (value.trim()) params.set(key, value.trim());
        });
        const response = await authenticatedFetch(`${API_URL}?${params.toString()}`, {
          cache: 'no-store',
        });
        const data = await response.json();
        if (!response.ok) {
          setNotice({ type: 'error', text: data.error || 'Không tải được dữ liệu để xuất Excel.' });
          return;
        }
        if (activePanel === 'bundles' || activePanel === 'total') {
          exportBundleRows = Array.isArray(data.rows) ? data.rows : [];
          exportInventoryRows = [];
        } else if (activePanel === 'orders') {
          exportInventoryRows = [];
          exportOrderRows = Array.isArray(data.rows) ? data.rows : [];
        } else {
          exportInventoryRows = Array.isArray(data.rows) ? data.rows : [];
        }
      }

      const table = getPanelTableData(
        activePanel,
        exportHistoryRows,
        exportInventoryRows,
        exportOrderRows,
        exportBundleRows,
        activePanel === 'hq' ? exportInventoryRows : currentHqRows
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
      await loadPanel(activePanel, filters[activePanel]);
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
      await loadPanel(activePanel, filters[activePanel]);
    } catch {
      setNotice({ type: 'error', text: 'Lỗi kết nối khi xóa đơn kế hoạch.' });
    }
  };

  const panelTitle: Record<Panel, string> = {
    history: 'Lịch sử quét vào Layout',
    inventory: 'Tồn kho tổng hợp',
    bundles: 'Thống kê bộ theo tồn kho',
    orders: 'Đơn kế hoạch',
    total: 'Thống kê bộ · tồn kho + phiếu chưa sản xuất',
    hq: 'Tồn kho BTP HQ',
    unplanned: 'Tồn kho không có kế hoạch',
    defective: 'Sản phẩm lỗi',
  };
  const scannerLabels: Partial<Record<Panel, string>> = {
    history: 'Quét vào vị trí Layout BTP',
    hq: hqScanMode === 'complete' ? 'Quét BTP HQ · Hoàn thành' : 'Quét thêm tồn kho BTP HQ',
    unplanned: 'Quét chuyển đến Tồn kho không có kế hoạch',
    defective: 'Quét chuyển đến Sản phẩm lỗi',
  };
  const setFilter = (key: string, value: string) => {
    closeBundleDetails();
    setFilters((previous) => ({
      ...previous,
      [activePanel]: { ...previous[activePanel], [key]: value },
    }));
  };
  const clearFilters = () => {
    closeBundleDetails();
    setFilters((previous) => ({ ...previous, [activePanel]: {} }));
  };
  const currentInventoryList =
    activePanel === 'inventory'
      ? currentInventoryRows
      : activePanel === 'unplanned'
        ? currentUnplannedRows
        : currentDefectiveRows;
  const panelPaginationFooter = panelHasMore[activePanel] ? (
    <Pressable
      accessibilityRole="button"
      disabled={loadingMorePanel}
      onPress={() => void loadMorePanel()}
      style={({ pressed }) => [
        styles.loadMoreButton,
        pressed && styles.buttonPressed,
        loadingMorePanel && styles.buttonDisabled,
      ]}
    >
      {loadingMorePanel ? (
        <ActivityIndicator color="#2563eb" />
      ) : (
        <Text style={styles.loadMoreText}>Tải thêm 100 dòng</Text>
      )}
    </Pressable>
  ) : undefined;

  return (
    <View style={[styles.container, compact && styles.containerCompact]}>
      <View style={styles.pageHeader}>
        <View>
          <Text style={styles.title}>Layout Tổng BTP</Text>
          <Text style={styles.subtitle}>
            Quét phiếu chờ vào tồn kho, theo dõi bộ và kế hoạch sản xuất.
          </Text>
        </View>
        <View style={styles.loadingIndicatorSlot}>
          {loading ? <ActivityIndicator color="#2563eb" /> : null}
        </View>
      </View>

      {scannerLabels[activePanel] ? (
        <View style={styles.scanCard}>
          <View style={styles.scanInputWrap}>
            {activePanel === 'hq' ? (
              <View style={styles.hqScanModes}>
                {[
                  { value: 'pending', label: 'Quét theo Gia công' },
                  { value: 'complete', label: 'Quét Hoàn thành' },
                ].map((mode) => {
                  const selected = hqScanMode === mode.value;
                  return (
                    <Pressable
                      key={mode.value}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() => {
                        setHqScanMode(mode.value as 'pending' | 'complete');
                        setNotice(null);
                      }}
                      style={[styles.hqScanMode, selected && styles.hqScanModeActive]}
                    >
                      <Text style={[styles.hqScanModeText, selected && styles.hqScanModeTextActive]}>
                        {mode.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
            <Text style={styles.fieldLabel}>{scannerLabels[activePanel]} · quét QR rồi nhấn Enter</Text>
            <TextInput
              ref={scanInputRef}
              value={scanInputs[activePanel] || ''}
              onChangeText={(value) =>
                setScanInputs((previous) => ({ ...previous, [activePanel]: value }))
              }
              onSubmitEditing={() => void handleScan()}
              placeholder={
                activePanel === 'hq'
                  ? hqScanMode === 'complete'
                    ? 'Quét mã mới vào BTP HQ với trạng thái Hoàn thành'
                    : 'Quét mã mới vào BTP HQ; trạng thái lấy theo Gia công'
                  : activePanel === 'history'
                    ? 'Quét phiếu chờ hoặc QR đang ở vị trí khác'
                    : `Quét QR đang có trong tồn kho để chuyển vị trí`
              }
              placeholderTextColor="#94a3b8"
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="done"
              editable={canScanActivePanel && !scanning}
              style={styles.scanInput}
            />
          </View>
          {scanning ? <ActivityIndicator color="#2563eb" /> : null}
        </View>
      ) : null}

      {scannerLabels[activePanel] && !canScanActivePanel ? (
        <Text style={styles.permissionHint}>Tài khoản chưa được cấp quyền quét hoặc chuyển tồn kho tại mục này.</Text>
      ) : null}
      <View
        accessibilityLiveRegion="polite"
        style={[
          styles.noticeSlot,
          !notice && styles.noticeSlotEmpty,
          notice?.type === 'error' && styles.noticeError,
        ]}
      >
        <Text
          numberOfLines={2}
          style={[styles.notice, notice?.type === 'error' && styles.noticeErrorText]}
          accessibilityLabel={notice?.text}
        >
          {notice?.text || ''}
        </Text>
      </View>

      <View style={styles.panelButtons}>
        {PANEL_OPTIONS.map((option) => (
          <Pressable
            key={option.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: activePanel === option.key }}
            onPress={() => {
              router.setParams({ panel: option.key, q: undefined });
              setConfirmingQr(null);
              setConfirmingHqQr(null);
              closeBundleDetails();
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
                ? 'Lịch sử tải theo trang; các điều kiện lọc áp dụng trên toàn bộ lịch sử.'
                : activePanel === 'inventory'
                  ? 'Tổng hợp tồn ở ba vị trí và BTP HQ; quét trên từng panel để chuyển đúng vị trí.'
                  : activePanel === 'bundles' || activePanel === 'total'
                    ? 'Mở từng mã sản phẩm để xem số lượng các mã dây theo từng vị trí.'
                    : activePanel === 'orders'
                      ? 'Dán hai cột Mã SP và Số lượng từ Excel; lưu sẽ thay thế toàn bộ danh sách cũ.'
                      : activePanel === 'hq'
                        ? 'Chỉ nhận mã chưa trùng dữ liệu in phiếu hoặc tồn kho. Trạng thái thường lấy theo Gia công trong Sublist; chế độ Hoàn thành ghi đè trạng thái.'
                        : 'Quét QR đang có trong tồn kho để chuyển vị trí; không tạo thêm số lượng.'}
            </Text>
          </View>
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

        <View style={styles.filterGrid}>
          {PANEL_FILTER_FIELDS[activePanel].map((field) => (
            <View key={field.key} style={styles.filterField}>
              <Text style={styles.filterLabel}>{field.label}</Text>
              {field.type === 'order-status' ? (
                <View style={styles.filterChoiceRow}>
                  {[
                    { value: '', label: 'Tất cả' },
                    { value: 'yes', label: 'Có đơn' },
                    { value: 'no', label: 'Không đơn' },
                  ].map((choice) => (
                    <Pressable
                      key={choice.value || 'all'}
                      accessibilityRole="button"
                      accessibilityState={{ selected: (activeFilters.has_order || '') === choice.value }}
                      onPress={() => setFilter(field.key, choice.value)}
                      style={[
                        styles.filterChoice,
                        (activeFilters.has_order || '') === choice.value && styles.filterChoiceActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.filterChoiceText,
                          (activeFilters.has_order || '') === choice.value && styles.filterChoiceTextActive,
                        ]}
                      >
                        {choice.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              ) : (
                <TextInput
                  value={activeFilters[field.key] || ''}
                  onChangeText={(value) => setFilter(field.key, value)}
                  placeholder={field.placeholder}
                  placeholderTextColor="#94a3b8"
                  style={styles.filterInput}
                />
              )}
            </View>
          ))}
          <Pressable
            accessibilityRole="button"
            onPress={clearFilters}
            style={styles.clearFiltersButton}
          >
            <Text style={styles.clearFiltersText}>Xóa lọc</Text>
          </Pressable>
        </View>

        <View style={styles.totalSummary}>
          <Text style={styles.totalSummaryLabel}>
            {activePanel === 'bundles' || activePanel === 'total'
              ? 'Tổng số bộ'
              : 'Tổng số lượng'}
          </Text>
          <Text style={styles.totalSummaryValue}>
            {loading || !dataIsCurrent ? '...' : formatQuantity(currentTotals.quantity)}
          </Text>
          <Text style={styles.totalSummaryRows}>
            {loading || !dataIsCurrent
              ? 'Đang lọc dữ liệu'
              : `${formatQuantity(currentTotals.rows)} ${
                  activePanel === 'bundles' || activePanel === 'total' ? 'mã sản phẩm' : 'mã'
                }`}
          </Text>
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
                disabled={!permissions.deleteOrders}
                onPress={() => void handleClearOrders()}
                style={({ pressed }) => [
                  styles.clearButton,
                  !permissions.deleteOrders && styles.buttonDisabled,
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
            data={currentHistoryRows}
            keyExtractor={(row) => row.qr_code}
            ListHeaderComponent={
              compact ? undefined : (
                <TableHeader
                  cells={[
                    { label: 'Mã QR', style: styles.qrColumn },
                    { label: 'Mã dây', style: styles.madayColumn },
                    { label: 'Số lượng', style: styles.quantityColumn },
                    { label: 'Trạng thái', style: styles.statusColumn },
                    { label: 'Thời gian', style: styles.timeColumn },
                    ...(hasDeletableHistory
                      ? [{ label: 'Thao tác', style: styles.actionColumn }]
                      : []),
                  ]}
                />
              )
            }
            renderItem={({ item }) =>
              compact ? (
                <View style={styles.mobileDataCard}>
                  <Text style={styles.tableCellStrong}>{item.qr_code}</Text>
                  <Text style={styles.tableCell}>Mã dây: {item.maday} · SL: {formatQuantity(item.quantity)}</Text>
                  <Text style={item.status === 'Hoàn thành' ? styles.statusDone : styles.statusWaiting}>
                    {item.status}
                  </Text>
                  <Text style={styles.subtleText}>{item.scanned_at}</Text>
                  {item.canDelete && (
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
                  canDelete={item.canDelete}
                  showActionColumn={hasDeletableHistory}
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
                {loading || !dataIsCurrent ? 'Đang tải...' : 'Chưa có mã nào được quét vào Layout.'}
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

        {(activePanel === 'inventory' ||
          activePanel === 'unplanned' ||
          activePanel === 'defective') && (
          <FlatList
            data={currentInventoryList}
            keyExtractor={(row) => row.qr_code}
            ListHeaderComponent={
              compact ? undefined : (
                <TableHeader
                  cells={[
                    { label: 'Mã QR', style: styles.qrColumn },
                    { label: 'Mã dây', style: styles.madayColumn },
                    { label: 'Số lượng', style: styles.quantityColumn },
                    { label: 'Trạng thái', style: styles.statusColumn },
                    { label: 'Vị trí', style: styles.statusColumn },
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
                  <Text style={styles.subtleText}>Vị trí: {item.location}</Text>
                  <Text style={styles.subtleText}>{item.scanned_at}</Text>
                </View>
              ) : (
                <InventoryTableRow row={item} />
              )
            }
            ListFooterComponent={panelPaginationFooter}
            contentContainerStyle={styles.listContent}
            ListEmptyComponent={
              <Text style={styles.emptyText}>
                {loading || !dataIsCurrent
                  ? 'Đang tải...'
                  : activePanel === 'unplanned'
                    ? 'Không có QR nào ở vị trí không có kế hoạch.'
                    : activePanel === 'defective'
                      ? 'Không có QR nào ở vị trí sản phẩm lỗi.'
                      : 'Tồn kho hiện đang trống.'}
              </Text>
            }
          />
        )}

        {activePanel === 'hq' && (
          <FlatList
            data={currentHqRows}
            keyExtractor={(row) => row.qr_code}
            ListHeaderComponent={
              compact ? undefined : (
                <TableHeader
                  cells={[
                    { label: 'Mã QR', style: styles.qrColumn },
                    { label: 'Mã dây', style: styles.madayColumn },
                    { label: 'Số lượng', style: styles.quantityColumn },
                    { label: 'Trạng thái', style: styles.statusColumn },
                    { label: 'Vị trí', style: styles.statusColumn },
                    { label: 'Thời gian thêm', style: styles.timeColumn },
                    ...(permissions.deleteHq ? [{ label: 'Thao tác', style: styles.actionColumn }] : []),
                  ]}
                />
              )
            }
            renderItem={({ item }) =>
              compact ? (
                <View style={styles.mobileDataCard}>
                  <Text style={styles.tableCellStrong}>{item.qr_code}</Text>
                  <Text style={styles.tableCell}>{item.maday} · SL {formatQuantity(item.quantity)}</Text>
                  <Text style={
                    item.status === 'Hoàn thành' || item.status === 'Hoàn thành gia công Grommet'
                      ? styles.statusDone
                      : styles.statusWaiting
                  }>
                    {item.status}
                  </Text>
                  <Text style={styles.subtleText}>Vị trí: BTP HQ</Text>
                  <Text style={styles.subtleText}>{item.scanned_at}</Text>
                  {permissions.deleteHq && (
                    confirmingHqQr === item.qr_code ? (
                      <View style={styles.confirmActions}>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => void handleDeleteHq(item.qr_code)}
                          style={[styles.confirmButton, styles.confirmDeleteButton]}
                        >
                          <Text style={styles.confirmDeleteText}>Xác nhận xóa</Text>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => setConfirmingHqQr(null)}
                          style={styles.confirmButton}
                        >
                          <Text style={styles.cancelText}>Hủy</Text>
                        </Pressable>
                      </View>
                    ) : (
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => setConfirmingHqQr(item.qr_code)}
                        style={styles.deleteButton}
                      >
                        <Text style={styles.deleteButtonText}>Xóa BTP HQ</Text>
                      </Pressable>
                    )
                  )}
                </View>
              ) : (
                <View style={styles.tableRow}>
                  <Text numberOfLines={1} style={[styles.tableCellStrong, styles.qrColumn]}>
                    {item.qr_code}
                  </Text>
                  <Text numberOfLines={1} style={[styles.tableCell, styles.madayColumn]}>
                    {item.maday}
                  </Text>
                  <Text numberOfLines={1} style={[styles.tableCell, styles.quantityColumn]}>
                    {formatQuantity(item.quantity)}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.tableCell,
                      styles.statusColumn,
                      item.status === 'Hoàn thành' || item.status === 'Hoàn thành gia công Grommet'
                        ? styles.statusDone
                        : styles.statusWaiting,
                    ]}
                  >
                    {item.status}
                  </Text>
                  <Text numberOfLines={1} style={[styles.tableCell, styles.statusColumn]}>
                    BTP HQ
                  </Text>
                  <Text numberOfLines={1} style={[styles.tableCell, styles.timeColumn]}>
                    {item.scanned_at}
                  </Text>
                  {permissions.deleteHq && (
                    <View style={styles.actionColumn}>
                      {confirmingHqQr === item.qr_code ? (
                        <View style={styles.confirmActions}>
                          <Pressable
                            accessibilityRole="button"
                            onPress={() => void handleDeleteHq(item.qr_code)}
                            style={[styles.confirmButton, styles.confirmDeleteButton]}
                          >
                            <Text style={styles.confirmDeleteText}>Xác nhận</Text>
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            onPress={() => setConfirmingHqQr(null)}
                            style={styles.confirmButton}
                          >
                            <Text style={styles.cancelText}>Hủy</Text>
                          </Pressable>
                        </View>
                      ) : (
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => setConfirmingHqQr(item.qr_code)}
                          style={styles.deleteButton}
                        >
                          <Text style={styles.deleteButtonText}>Xóa</Text>
                        </Pressable>
                      )}
                    </View>
                  )}
                </View>
              )
            }
            ListFooterComponent={panelPaginationFooter}
            contentContainerStyle={styles.listContent}
            ListEmptyComponent={
              <Text style={styles.emptyText}>
                {loading || !dataIsCurrent ? 'Đang tải...' : 'Chưa có mã nào trong BTP HQ.'}
              </Text>
            }
          />
        )}

        {activePanel === 'orders' && (
          <FlatList
            data={currentOrderRows}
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
            ListFooterComponent={panelPaginationFooter}
            contentContainerStyle={styles.listContent}
            ListEmptyComponent={
              <Text style={styles.emptyText}>
                {loading || !dataIsCurrent ? 'Đang tải...' : 'Chưa có đơn kế hoạch phù hợp.'}
              </Text>
            }
          />
        )}

        {(activePanel === 'bundles' || activePanel === 'total') && (
          <FlatList
            data={currentBundleRows}
            keyExtractor={bundleRowKeyExtractor}
            renderItem={renderBundleRow}
            initialNumToRender={12}
            maxToRenderPerBatch={12}
            windowSize={7}
            removeClippedSubviews={Platform.OS !== 'web'}
            contentContainerStyle={styles.bundleListContent}
            ListFooterComponent={panelPaginationFooter}
            ListEmptyComponent={
              <Text style={styles.emptyText}>
                {loading || !bundleRowsAreCurrent
                  ? 'Đang tải...'
                  : 'Không có sản phẩm nào đang có tồn theo các mã dây trong Sublist.'}
              </Text>
            }
          />
        )}
      </View>
      <Modal
        visible={selectedBundle !== null}
        transparent
        animationType="fade"
        onRequestClose={closeBundleDetails}
      >
        <View style={styles.bundleModalBackdrop}>
          <View style={[styles.bundleModalCard, compact && styles.bundleModalCardCompact]}>
            <View style={styles.bundleModalHeader}>
              <View style={styles.bundleProduct}>
                <Text style={styles.bundleModalTitle}>{selectedBundle?.masp}</Text>
                {selectedBundle?.tensanpham ? (
                  <Text style={styles.subtleText}>{selectedBundle.tensanpham}</Text>
                ) : null}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Đóng chi tiết thống kê bộ"
                onPress={closeBundleDetails}
                style={styles.bundleModalClose}
              >
                <Text style={styles.bundleModalCloseText}>Đóng</Text>
              </Pressable>
            </View>
            <View style={styles.bundleModalSummary}>
              <Text style={styles.bundleCount}>
                {formatQuantity(selectedBundle?.bundleCount || 0)} bộ
              </Text>
              <Text
                style={[
                  styles.orderBadge,
                  selectedBundle?.orderQuantity === null
                    ? styles.noOrderBadge
                    : styles.hasOrderBadge,
                ]}
              >
                {selectedBundle?.orderQuantity == null
                  ? 'Không có đơn'
                  : `Có đơn · ${formatQuantity(selectedBundle.orderQuantity)}`}
              </Text>
            </View>
            <Text style={styles.bundleModalHint}>
              Sản phẩm lỗi được tách riêng; phiếu chờ tính vào cột chưa hoàn thành.
            </Text>
            {bundleDetailLoading ? (
              <View style={styles.bundleDetailLoading}>
                <ActivityIndicator color="#2563eb" />
                <Text style={styles.subtleText}>Đang tải chi tiết...</Text>
              </View>
            ) : bundleDetailError ? (
              <Text style={styles.bundleDetailError}>{bundleDetailError}</Text>
            ) : (
              <FlatList
                data={bundleDetail?.madays || []}
                keyExtractor={bundleComponentKeyExtractor}
                renderItem={renderBundleComponent}
                initialNumToRender={12}
                maxToRenderPerBatch={12}
                windowSize={7}
                removeClippedSubviews={Platform.OS !== 'web'}
                style={styles.bundleDetailList}
                contentContainerStyle={styles.bundleDetailListContent}
                ListHeaderComponent={
                  <View style={styles.bundleDetailTableHeader}>
                    <Text style={[styles.bundleDetailHeaderCell, styles.bundleDetailCode]}>
                      MÃ DÂY
                    </Text>
                    <Text style={styles.bundleDetailHeaderCell}>ĐÃ HOÀN THÀNH</Text>
                    <Text style={styles.bundleDetailHeaderCell}>CHƯA HOÀN THÀNH</Text>
                    <Text style={styles.bundleDetailHeaderCell}>SẢN PHẨM LỖI</Text>
                  </View>
                }
                ListEmptyComponent={
                  <Text style={styles.emptyText}>Không có mã dây trong Sublist.</Text>
                }
              />
            )}
          </View>
        </View>
      </Modal>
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
  loadingIndicatorSlot: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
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
  hqScanModes: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  hqScanMode: {
    minHeight: 32,
    justifyContent: 'center',
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 7,
    backgroundColor: '#ffffff',
  },
  hqScanModeActive: {
    borderColor: '#2563eb',
    backgroundColor: '#eff6ff',
  },
  hqScanModeText: {
    color: '#475569',
    fontSize: 10,
    fontWeight: '600',
  },
  hqScanModeTextActive: {
    color: '#1d4ed8',
    fontWeight: '700',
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
  noticeSlot: {
    height: 44,
    justifyContent: 'center',
    paddingHorizontal: 11,
    borderRadius: 8,
    backgroundColor: '#dcfce7',
  },
  noticeSlotEmpty: {
    backgroundColor: 'transparent',
  },
  notice: {
    color: '#166534',
    fontSize: 12,
    fontWeight: '600',
  },
  noticeError: {
    backgroundColor: '#fee2e2',
  },
  noticeErrorText: {
    color: '#991b1b',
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
  filterGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-end',
    gap: 8,
  },
  filterField: {
    flexGrow: 1,
    flexBasis: 155,
    minWidth: 140,
    gap: 4,
  },
  filterLabel: {
    color: '#475569',
    fontSize: 10,
    fontWeight: '700',
  },
  filterInput: {
    minHeight: 36,
    paddingHorizontal: 9,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    color: '#0f172a',
    backgroundColor: '#ffffff',
    fontSize: 11,
  },
  filterChoiceRow: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  filterChoice: {
    minHeight: 32,
    justifyContent: 'center',
    paddingHorizontal: 8,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 7,
    backgroundColor: '#ffffff',
  },
  filterChoiceActive: {
    borderColor: '#2563eb',
    backgroundColor: '#eff6ff',
  },
  filterChoiceText: {
    color: '#475569',
    fontSize: 10,
    fontWeight: '600',
  },
  filterChoiceTextActive: {
    color: '#1d4ed8',
    fontWeight: '700',
  },
  clearFiltersButton: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 11,
    borderWidth: 1,
    borderColor: '#fecdd3',
    borderRadius: 8,
    backgroundColor: '#fff1f2',
  },
  clearFiltersText: {
    color: '#be123c',
    fontSize: 10,
    fontWeight: '700',
  },
  totalSummary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: '#eff6ff',
  },
  totalSummaryLabel: {
    color: '#1e40af',
    fontSize: 11,
    fontWeight: '700',
  },
  totalSummaryValue: {
    color: '#1d4ed8',
    fontSize: 15,
    fontWeight: '800',
  },
  totalSummaryRows: {
    marginLeft: 'auto',
    color: '#64748b',
    fontSize: 10,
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
  bundleModalBackdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    backgroundColor: 'rgba(15, 23, 42, 0.48)',
  },
  bundleModalCard: {
    width: '100%',
    height: '78%',
    maxWidth: 760,
    maxHeight: 700,
    padding: 16,
    borderRadius: 14,
    backgroundColor: '#ffffff',
  },
  bundleModalCardCompact: {
    height: '86%',
    padding: 12,
  },
  bundleModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  bundleModalTitle: {
    color: '#0f172a',
    fontSize: 18,
    fontWeight: '800',
  },
  bundleModalClose: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: '#f1f5f9',
  },
  bundleModalCloseText: {
    color: '#334155',
    fontSize: 12,
    fontWeight: '700',
  },
  bundleModalSummary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
  },
  bundleModalHint: {
    marginTop: 8,
    marginBottom: 10,
    color: '#64748b',
    fontSize: 11,
  },
  bundleDetailLoading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  bundleDetailError: {
    paddingVertical: 16,
    color: '#b91c1c',
    fontSize: 12,
  },
  bundleDetailList: {
    flex: 1,
  },
  bundleDetailListContent: {
    gap: 6,
    paddingBottom: 8,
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
    alignItems: 'flex-start',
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
  bundleWireSummary: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
    marginTop: 5,
  },
  bundleWireChip: {
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 7,
    backgroundColor: '#f8fafc',
  },
  bundleWireChipEmpty: {
    borderColor: '#fecaca',
    backgroundColor: '#fee2e2',
  },
  bundleWireCode: {
    flexShrink: 1,
    color: '#475569',
    fontSize: 10,
  },
  bundleWireCount: {
    color: '#0f172a',
    fontSize: 10,
    fontWeight: '700',
  },
  bundleWireTextEmpty: {
    color: '#b91c1c',
    fontWeight: '800',
  },
  bundleDetailTableHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 40,
    paddingHorizontal: 6,
    borderWidth: 1,
    borderColor: '#dbe3ec',
    borderRadius: 7,
    backgroundColor: '#f8fafc',
  },
  bundleDetailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 38,
    paddingHorizontal: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  bundleDetailHeaderCell: {
    flex: 1,
    paddingHorizontal: 2,
    color: '#047857',
    textAlign: 'center',
    fontSize: 9,
    lineHeight: 12,
    fontWeight: '800',
  },
  bundleDetailCell: {
    flex: 1,
    paddingHorizontal: 2,
  },
  bundleDetailCode: {
    flex: 1.35,
    color: '#334155',
    textAlign: 'left',
    fontSize: 10,
    fontWeight: '600',
  },
  bundleDetailValueCell: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 2,
  },
  bundleDoneValue: {
    minWidth: 30,
    paddingHorizontal: 5,
    paddingVertical: 3,
    borderRadius: 5,
    color: '#64748b',
    backgroundColor: '#f1f5f9',
    textAlign: 'center',
    fontSize: 10,
    fontWeight: '700',
  },
  bundleDoneValuePositive: {
    color: '#047857',
    backgroundColor: '#d1fae5',
  },
  bundlePendingValue: {
    minWidth: 30,
    paddingHorizontal: 5,
    paddingVertical: 3,
    borderRadius: 5,
    color: '#64748b',
    backgroundColor: '#f1f5f9',
    textAlign: 'center',
    fontSize: 10,
    fontWeight: '700',
  },
  bundlePendingValuePositive: {
    color: '#b91c1c',
    backgroundColor: '#fee2e2',
  },
  bundleErrorValue: {
    minWidth: 30,
    paddingHorizontal: 5,
    paddingVertical: 3,
    borderRadius: 5,
    color: '#64748b',
    backgroundColor: '#f1f5f9',
    textAlign: 'center',
    fontSize: 10,
    fontWeight: '700',
  },
  bundleErrorValuePositive: {
    color: '#9a3412',
    backgroundColor: '#ffedd5',
  },
});

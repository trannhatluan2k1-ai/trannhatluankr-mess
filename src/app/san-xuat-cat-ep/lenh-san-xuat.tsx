import React, { useEffect, useRef, useState } from 'react';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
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

type TextInputRef = React.ComponentRef<typeof TextInput>;

type HistoryItem = {
  id: number;
  qr_code: string;
  quantity: number;
  scanned_at: string;
};

type PendingOrderItem = {
  id: number;
  qr_code: string;
  quantity: number;
  tensanpham: string;
  daydien: string;
  chieudai: string;
  gctera: string;
  gcseala: string;
  gcterb: string;
  gcsealb: string;
  tera: string;
  seala: string;
  terb: string;
  sealb: string;
  tg: string;
  gc: string;
  scanned_at: string;
};

type Meta = {
  historyTotal: number;
  historyMatchTotal: number;
  historyQuantityTotal: number;
  pendingTotal: number;
  pendingMatchTotal: number;
  pendingQuantityTotal: number;
  overdueTotal: number;
};

type Permissions = {
  add: boolean;
  edit: boolean;
  delete: boolean;
  deleteOld: boolean;
};

type TimeFilter = 'all' | 'overdue' | 'normal';

type TextFilterKey =
  | 'qr_code'
  | 'tensanpham'
  | 'daydien'
  | 'tera'
  | 'seala'
  | 'terb'
  | 'sealb'
  | 'gc';

type PendingFilters = Record<TextFilterKey, string> & { time: TimeFilter };

const PENDING_COLUMNS: { key: TextFilterKey; label: string; shortLabel: string }[] = [
  { key: 'qr_code', label: 'Mã QR', shortLabel: 'Mã QR' },
  { key: 'tensanpham', label: 'Tên sản phẩm', shortLabel: 'Sản phẩm' },
  { key: 'daydien', label: 'Dây điện', shortLabel: 'Dây' },
  { key: 'tera', label: 'Terminal A', shortLabel: 'Term. A' },
  { key: 'seala', label: 'Seal A', shortLabel: 'Seal A' },
  { key: 'terb', label: 'Terminal B', shortLabel: 'Term. B' },
  { key: 'sealb', label: 'Seal B', shortLabel: 'Seal B' },
  { key: 'gc', label: 'Gia công', shortLabel: 'Gia công' },
];

const EMPTY_FILTERS: PendingFilters = {
  qr_code: '',
  tensanpham: '',
  daydien: '',
  tera: '',
  seala: '',
  terb: '',
  sealb: '',
  gc: '',
  time: 'all',
};

const API_URL = '/api/san-xuat-cat-ep/lenh-san-xuat';
const VERSION_URL = '/api/san-xuat-cat-ep/lenh-san-xuat/version';
const AUTO_REFRESH_MS = 10_000; // giảm truy vấn thống kê toàn bảng khi tự làm mới
const FILTER_DEBOUNCE_MS = 250; // chờ người dùng gõ xong rồi mới truy vấn

const OVERDUE_DAYS = 2; // phải khớp OVERDUE_DAYS ở file API
const OVERDUE_MS = OVERDUE_DAYS * 24 * 60 * 60 * 1000;
const OVERDUE_BG = '#fee2e2'; // đỏ nhạt

// scanned_at dạng "YYYY-MM-DD HH:mm:ss" (giờ local)
function isOverdue(scannedAt: string | undefined, nowMs: number): boolean {
  if (!scannedAt) return false;
  const t = new Date(String(scannedAt).replace(' ', 'T')).getTime();
  if (Number.isNaN(t)) return false;
  return nowMs - t > OVERDUE_MS;
}

function isPreviousMonth(scannedAt: string, currentMonth: string): boolean {
  const recordMonth = scannedAt.match(/^(\d{4}-\d{2})/)?.[1];
  return !recordMonth || recordMonth < currentMonth;
}

// Ghép tham số tìm kiếm gửi lên server (tìm trên TOÀN BỘ bảng)
function buildQuery(historyFilter: string, pf: PendingFilters, mobilePendingQuery = ''): string {
  const sp = new URLSearchParams();
  if (historyFilter.trim()) sp.set('hq', historyFilter.trim());
  if (mobilePendingQuery.trim()) sp.set('p_q', mobilePendingQuery.trim());
  for (const column of PENDING_COLUMNS) {
    const value = pf[column.key].trim();
    if (value) sp.set(`p_${column.key}`, value);
  }
  if (pf.time !== 'all') sp.set('p_time', pf.time);
  return sp.toString();
}

function formatQuantity(value: number): string {
  return new Intl.NumberFormat('vi-VN').format(value);
}

// Làm sạch 1 ô khi copy dạng TSV (dán vào Excel / Google Sheets)
function cell(v: unknown): string {
  return String(v ?? '').replace(/[\t\r\n]+/g, ' ').trim();
}

// Copy vào clipboard; có fallback cho trường hợp chạy http (không phải https)
async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      (typeof window === 'undefined' || window.isSecureContext)
    ) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // thử cách dự phòng bên dưới
  }
  try {
    if (typeof document === 'undefined') return false;
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '0';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function fileStamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(
    d.getMinutes()
  )}${p(d.getSeconds())}`;
}

function getGcColor(gcVal: string | undefined): string {
  const normalized = String(gcVal ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

  if (normalized === 'tự động' || normalized === 'tu dong') {
    return '#16a34a'; // xanh
  }
  if (normalized === 'bán tđ' || normalized === 'ban td' || normalized === 'bán td') {
    return '#dc2626'; // đỏ
  }
  return '#7c3aed'; // tím
}

const MobileHistoryCard = React.memo(function MobileHistoryCard({
  row,
  deleting,
  canDelete,
  canDeleteOld,
  currentMonth,
  onDelete,
}: {
  row: HistoryItem;
  deleting: boolean;
  canDelete: boolean;
  canDeleteOld: boolean;
  currentMonth: string;
  onDelete: (item: HistoryItem) => void;
}) {
  const isOldRecord = isPreviousMonth(row.scanned_at, currentMonth);
  const canDeleteItem = isOldRecord ? canDeleteOld : canDelete;
  const showDelete = canDelete || canDeleteOld;
  const locked = showDelete && !canDeleteItem;
  return (
    <View style={styles.mobileCard}>
      <View style={styles.mobileCardHeader}>
        <Text accessibilityLabel={row.qr_code} numberOfLines={2} style={styles.mobileQr}>
          {row.qr_code}
        </Text>
        {showDelete && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Xóa mã QR ${row.qr_code}`}
            disabled={deleting || locked}
            onPress={() => onDelete(row)}
            style={({ pressed }) => [
              styles.mobileDeleteButton,
              locked && styles.mobileDeleteLocked,
              (pressed || deleting) && styles.btnPressed,
            ]}
          >
            <Text style={styles.mobileDeleteText}>
              {deleting ? 'Đang xóa...' : locked ? 'Khóa tháng' : 'Xóa'}
            </Text>
          </Pressable>
        )}
      </View>
      {locked && (
        <Text style={styles.mobileSubtle}>
          {isOldRecord ? 'Cần quyền xóa dữ liệu tháng trước' : 'Cần quyền xóa trong tháng này'}
        </Text>
      )}
      <Text style={styles.mobileSubtle}>Quét lúc: {row.scanned_at}</Text>
    </View>
  );
});

const MobilePendingCard = React.memo(function MobilePendingCard({
  row,
  overdue,
}: {
  row: PendingOrderItem;
  overdue: boolean;
}) {
  return (
    <View style={[styles.mobileCard, overdue && styles.mobileOverdueCard]}>
      <View style={styles.mobileCardHeader}>
        <Text accessibilityLabel={row.qr_code} numberOfLines={2} style={styles.mobileQr}>
          {row.qr_code}
        </Text>
        <Text style={[styles.mobileStatus, overdue && styles.mobileOverdueText]}>
          {overdue ? 'QUÁ HẠN' : 'ĐANG CHỜ'}
        </Text>
      </View>
      <Text style={styles.mobileProduct}>{row.tensanpham || 'Chưa có tên sản phẩm'}</Text>
      <View style={styles.mobileDetails}>
        <Text style={styles.mobileDetail}>Dây điện: {row.daydien || '—'}</Text>
        <Text style={styles.mobileDetail}>Chiều dài: {row.chieudai || '—'}</Text>
        <View style={styles.mobilePartRow}>
          <Text style={styles.mobileDetail}>Terminal A:</Text>
          <Text style={[styles.mobilePartValue, { color: getGcColor(row.gctera) }]}>
            {row.tera || '—'}
          </Text>
          <Text style={styles.mobileDetail}>Seal A:</Text>
          <Text style={[styles.mobilePartValue, { color: getGcColor(row.gcseala) }]}>
            {row.seala || '—'}
          </Text>
        </View>
        <View style={styles.mobilePartRow}>
          <Text style={styles.mobileDetail}>Terminal B:</Text>
          <Text style={[styles.mobilePartValue, { color: getGcColor(row.gcterb) }]}>
            {row.terb || '—'}
          </Text>
          <Text style={styles.mobileDetail}>Seal B:</Text>
          <Text style={[styles.mobilePartValue, { color: getGcColor(row.gcsealb) }]}>
            {row.sealb || '—'}
          </Text>
        </View>
        <Text style={styles.mobileDetail}>Gia công: {row.gc || '—'}</Text>
      </View>
      <Text style={[styles.mobileSubtle, overdue && styles.mobileOverdueText]}>
        Quét lúc: {row.scanned_at}
      </Text>
    </View>
  );
});

const PendingTableRow = React.memo(function PendingTableRow({
  row,
  overdue,
}: {
  row: PendingOrderItem;
  overdue: boolean;
}) {
  return (
    <View style={[styles.pendingTableRow, overdue && styles.pendingTableRowOverdue]}>
      <View style={styles.pendingQrColumn}>
        <Text accessibilityLabel={row.qr_code} numberOfLines={1} style={styles.pendingCellStrong}>
          {row.qr_code}
        </Text>
        <Text numberOfLines={1} style={styles.pendingCellSubtle}>
          {row.scanned_at}
        </Text>
      </View>
      <Text numberOfLines={1} style={[styles.pendingProductColumn, styles.pendingCell]}>
        {row.tensanpham || '—'}
      </Text>
      <Text numberOfLines={1} style={[styles.pendingWireColumn, styles.pendingCell]}>
        {row.daydien || '—'}
      </Text>
      <Text
        numberOfLines={1}
        style={[
          styles.pendingPartColumn,
          styles.pendingCellStrong,
          { color: getGcColor(row.gctera) },
        ]}
      >
        {row.tera || '—'}
      </Text>
      <Text
        numberOfLines={1}
        style={[
          styles.pendingPartColumn,
          styles.pendingCellStrong,
          { color: getGcColor(row.gcseala) },
        ]}
      >
        {row.seala || '—'}
      </Text>
      <Text
        numberOfLines={1}
        style={[
          styles.pendingPartColumn,
          styles.pendingCellStrong,
          { color: getGcColor(row.gcterb) },
        ]}
      >
        {row.terb || '—'}
      </Text>
      <Text
        numberOfLines={1}
        style={[
          styles.pendingPartColumn,
          styles.pendingCellStrong,
          { color: getGcColor(row.gcsealb) },
        ]}
      >
        {row.sealb || '—'}
      </Text>
      <Text numberOfLines={1} style={[styles.pendingGcColumn, styles.pendingCell]}>
        {row.gc || '—'}
      </Text>
      <Text
        numberOfLines={1}
        style={[styles.pendingStatusColumn, styles.pendingCellStatus, overdue && styles.mobileOverdueText]}
      >
        {overdue ? 'QUÁ HẠN' : 'ĐANG CHỜ'}
      </Text>
    </View>
  );
});

export default function LenhSanXuatScreen() {
  const { width: windowWidth } = useWindowDimensions();
  const isMobileLayout = Platform.OS !== 'web' || windowWidth < 1100;
  const scanInputRef = useRef<TextInputRef | null>(null);
  const hasLoadedOnceRef = useRef(false);

  // --- Tự động load lại ---
  const filtersRef = useRef<{ history: string; pending: PendingFilters; mobilePending: string }>({
    history: '',
    pending: EMPTY_FILTERS,
    mobilePending: '',
  }); // bộ lọc mới nhất (cho poll / lần tải kế tiếp)
  const firstFilterRunRef = useRef(true);
  const lastVersionRef = useRef(''); // version dữ liệu đã tải gần nhất
  const inFlightRef = useRef(false); // đang có request poll chạy
  const busyRef = useRef(false); // đang lưu / xóa -> tạm dừng poll
  const requestSeqRef = useRef(0); // bỏ kết quả của request cũ

  const [qrInput, setQrInput] = useState('');
  const [submittingScan, setSubmittingScan] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [historyList, setHistoryList] = useState<HistoryItem[]>([]);
  const [pendingList, setPendingList] = useState<PendingOrderItem[]>([]);
  const historyListRef = useRef<HistoryItem[]>([]);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [loadingHistoryMore, setLoadingHistoryMore] = useState(false);
  const [meta, setMeta] = useState<Meta>({
    historyTotal: 0,
    historyMatchTotal: 0,
    historyQuantityTotal: 0,
    pendingTotal: 0,
    pendingMatchTotal: 0,
    pendingQuantityTotal: 0,
    overdueTotal: 0,
  });
  const [currentMonth, setCurrentMonth] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });
  const [permissions, setPermissions] = useState<Permissions>({
    add: false,
    edit: false,
    delete: false,
    deleteOld: false,
  });
  const [deletingId, setDeletingId] = useState<number | null>(null);

  // Bộ lọc phiếu được kết hợp phía máy chủ; ô tìm tổng hợp là tùy chọn trên mobile.
  const [historyFilter, setHistoryFilter] = useState('');
  const [pendingFilters, setPendingFilters] = useState<PendingFilters>(EMPTY_FILTERS);
  const [mobilePendingFilter, setMobilePendingFilter] = useState('');
  const [showPendingFilters, setShowPendingFilters] = useState(false);
  const [mobileTab, setMobileTab] = useState<'pending' | 'history'>('pending');

  // Mốc "bây giờ" cập nhật mỗi phút để phiếu tự chuyển sang quá hạn
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [banner, setBanner] = useState<{
    type: 'ok' | 'err' | 'idle';
    text: string;
  }>({
    type: 'idle',
    text: 'Sẵn sàng quét mã QR...',
  });

  const focusScanBox = () => {
    requestAnimationFrame(() => {
      scanInputRef.current?.focus();
    });
  };

  const hasHistoryFilter = historyFilter.trim() !== '';
  const hasPendingFilter =
    mobilePendingFilter.trim() !== '' ||
    pendingFilters.time !== 'all' ||
    PENDING_COLUMNS.some((column) => pendingFilters[column.key].trim() !== '');

  const setHistoryRows = (rows: HistoryItem[]) => {
    historyListRef.current = rows;
    setHistoryList(rows);
  };

  // Lịch sử phân trang; phiếu chưa sản xuất luôn tải toàn bộ danh sách đang chờ.
  const loadData = async (
    silent = false,
    append?: 'history'
  ): Promise<boolean> => {
    if (silent && inFlightRef.current) return false;
    inFlightRef.current = true;
    const seq = ++requestSeqRef.current;

    try {
      const sp = new URLSearchParams(
        buildQuery(
          filtersRef.current.history,
          filtersRef.current.pending,
          filtersRef.current.mobilePending
        )
      );
      if (append === 'history') {
        const cursor = historyListRef.current[historyListRef.current.length - 1]?.id;
        if (cursor === undefined) return false;
        sp.set('h_before', String(cursor));
      }
      const query = sp.toString();
      const endpoint = query ? `${API_URL}?${query}` : API_URL;

      const res = await authenticatedFetch(endpoint, { cache: 'no-store' });
      const data = await res.json();

      // Đã có request mới hơn -> bỏ kết quả này
      if (seq !== requestSeqRef.current) return false;

      if (!res.ok) {
        if (!silent) {
          setBanner({
            type: 'err',
            text: data.error || 'Không tải được dữ liệu lệnh sản xuất',
          });
        }
        return false;
      }

      const nextHistory: HistoryItem[] = Array.isArray(data.history) ? data.history : [];
      const nextPending: PendingOrderItem[] = Array.isArray(data.pending) ? data.pending : [];

      if (append === 'history') {
        setHistoryRows([...historyListRef.current, ...nextHistory]);
        setHistoryHasMore(Boolean(data.historyHasMore));
      } else {
        const nextMeta: Meta = {
          historyTotal: Number(data.historyTotal ?? nextHistory.length),
          historyMatchTotal: Number(data.historyMatchTotal ?? nextHistory.length),
          historyQuantityTotal: Number(data.historyQuantityTotal ?? 0),
          pendingTotal: Number(data.pendingTotal ?? nextPending.length),
          pendingMatchTotal: Number(data.pendingMatchTotal ?? nextPending.length),
          pendingQuantityTotal: Number(data.pendingQuantityTotal ?? 0),
          overdueTotal: Number(data.overdueTotal ?? 0),
        };
        setHistoryRows(nextHistory);
        setPendingList(nextPending);
        setHistoryHasMore(Boolean(data.historyHasMore));
        setMeta(nextMeta);
        if (data.permissions) setPermissions(data.permissions);
        if (typeof data.currentMonth === 'string') setCurrentMonth(data.currentMonth);

        // Ghi nhận version đi kèm dữ liệu để poll không tải lại thừa
        if (typeof data.v === 'string') lastVersionRef.current = data.v;

        if (!hasLoadedOnceRef.current) {
          hasLoadedOnceRef.current = true;
          setBanner({
            type: 'idle',
            text: `Đã sẵn sàng — Lịch sử: ${nextMeta.historyTotal} dòng | Chưa sản xuất: ${nextMeta.pendingTotal} dòng`,
          });
        }
      }
      return true;
    } catch {
      if (!silent) {
        setBanner({
          type: 'err',
          text: 'Lỗi kết nối tới máy chủ khi tải dữ liệu',
        });
      }
      return false;
    } finally {
      if (seq === requestSeqRef.current) inFlightRef.current = false;
    }
  };

  useEffect(() => {
    loadData();
    focusScanBox();

    // Hỏi version nhẹ; chỉ khi đổi mới tải lại 2 bảng
    const tick = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (busyRef.current) return;

      try {
        const res = await authenticatedFetch(VERSION_URL, { cache: 'no-store' });
        if (!res.ok) return;
        const { v } = await res.json();
        if (!v || v === lastVersionRef.current) return;
        await loadData(true);
      } catch {
        // lỗi mạng thoáng qua: bỏ qua, lần sau thử lại
      }
    };

    const timer = setInterval(tick, AUTO_REFRESH_MS);

    // Mỗi phút: cập nhật mốc thời gian (phiếu vừa quá 2 ngày chuyển đỏ) và tải ngầm
    // để số "quá hạn" và kết quả lọc Quá hạn/Bình thường luôn đúng.
    const minuteTimer = setInterval(() => {
      setNowMs(Date.now());
      if (!busyRef.current) loadData(true);
    }, 60 * 1000);

    // Quay lại tab thì kiểm tra ngay
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        setNowMs(Date.now());
        tick();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisible);
    }

    return () => {
      clearInterval(timer);
      clearInterval(minuteTimer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisible);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Khi đổi bộ lọc: bỏ các trang đã nạp và tải lại trang đầu tiên sau debounce.
  useEffect(() => {
    filtersRef.current = {
      history: historyFilter,
      pending: pendingFilters,
      mobilePending: mobilePendingFilter,
    };
    if (firstFilterRunRef.current) {
      firstFilterRunRef.current = false;
      return;
    }
    const t = setTimeout(() => {
      loadData(false);
    }, FILTER_DEBOUNCE_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyFilter, pendingFilters, mobilePendingFilter]);

  const loadMoreHistory = async () => {
    if (!historyHasMore || loadingHistoryMore) return;
    setLoadingHistoryMore(true);
    try {
      await loadData(false, 'history');
    } finally {
      setLoadingHistoryMore(false);
    }
  };

  const setPendingTextFilter = (key: TextFilterKey, value: string) => {
    setPendingFilters((prev) => ({ ...prev, [key]: value }));
  };

  const setPendingTimeFilter = (value: TimeFilter) => {
    setPendingFilters((prev) => ({ ...prev, time: value }));
  };

  // Quét QR và nhấn Enter để lưu
  const handleScanSubmit = async () => {
    const code = qrInput.trim();
    if (!code || busyRef.current) return;

    busyRef.current = true;
    setSubmittingScan(true);
    try {
      const res = await authenticatedFetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ qr_code: code }),
      });
      const data = await res.json();

      if (!res.ok) {
        setBanner({
          type: 'err',
          text: data.error || 'Không thêm được mã QR',
        });
        setQrInput('');
        focusScanBox();
        return;
      }

      setQrInput('');
      setBanner({
        type: 'ok',
        text: data.matchedSublist
          ? `Đã lưu mã QR "${code}" (${data.scanned_at}) — SL: ${formatQuantity(data.quantity)} — Khớp sublist maday="${data.firstItem}"`
          : `Đã lưu mã QR "${code}" (${data.scanned_at}) — SL: ${formatQuantity(data.quantity)} — Không tìm thấy maday="${data.firstItem}" trong sublist`,
      });

      await loadData();
      focusScanBox();
    } catch {
      setBanner({
        type: 'err',
        text: 'Lỗi kết nối khi lưu mã QR',
      });
      focusScanBox();
    } finally {
      busyRef.current = false;
      setSubmittingScan(false);
    }
  };

  // Xóa item ở Lịch sử in phiếu -> đồng thời xóa ở Phiếu lệnh chưa sản xuất theo qr_code
  const handleDeleteHistoryItem = async (item: HistoryItem) => {
    if (busyRef.current) return;

    busyRef.current = true;
    setDeletingId(item.id);
    try {
      const res = await authenticatedFetch(
        `${API_URL}?id=${encodeURIComponent(String(item.id))}&qr_code=${encodeURIComponent(
          item.qr_code
        )}`,
        { method: 'DELETE' }
      );
      const data = await res.json();
      if (!res.ok) {
        setBanner({
          type: 'err',
          text: data.error || 'Không xóa được item',
        });
        return;
      }

      setBanner({
        type: 'ok',
        text: `Đã xóa mã QR "${item.qr_code}" ở Lịch sử in phiếu và Phiếu lệnh chưa sản xuất`,
      });
      await loadData();
      focusScanBox();
    } catch {
      setBanner({
        type: 'err',
        text: 'Lỗi kết nối khi xóa item',
      });
    } finally {
      busyRef.current = false;
      setDeletingId(null);
    }
  };

  // Copy bảng Lịch sử: đúng những dòng đang hiển thị trong bảng (đã áp dụng tìm kiếm)
  const handleCopyHistory = async () => {
    if (historyList.length === 0) {
      setBanner({ type: 'err', text: 'Bảng Lịch sử in phiếu đang trống, không có gì để copy' });
      return;
    }
    const lines = [
      ['#', 'Mã QR', 'Số lượng', 'Ngày giờ quét'].join('\t'),
      ...historyList.map((r, i) =>
        [i + 1, cell(r.qr_code), r.quantity, cell(r.scanned_at)].join('\t')
      ),
    ];
    const ok = await copyToClipboard(lines.join('\n'));
    setBanner(
      ok
        ? { type: 'ok', text: `Đã copy ${historyList.length} dòng của bảng Lịch sử in phiếu` }
        : { type: 'err', text: 'Không copy được vào clipboard' }
    );
    focusScanBox();
  };

  // Copy bảng Phiếu chưa sản xuất: đúng những dòng đang hiển thị trong bảng
  const handleCopyPending = async () => {
    if (pendingList.length === 0) {
      setBanner({ type: 'err', text: 'Bảng Phiếu lệnh chưa sản xuất đang trống, không có gì để copy' });
      return;
    }
    const header = [
      '#',
      'Mã QR',
      'Số lượng',
      'Tên sản phẩm',
      'Dây điện',
      'Chiều dài',
      'Terminal A',
      'Seal A',
      'Terminal B',
      'Seal B',
      'Gia công',
      'Thời gian',
    ];
    const lines = [
      header.join('\t'),
      ...pendingList.map((r, i) =>
        [
          i + 1,
          cell(r.qr_code),
          r.quantity,
          cell(r.tensanpham),
          cell(r.daydien),
          cell(r.chieudai),
          cell(r.tera),
          cell(r.seala),
          cell(r.terb),
          cell(r.sealb),
          cell(r.gc),
          cell(r.scanned_at),
        ].join('\t')
      ),
    ];
    const ok = await copyToClipboard(lines.join('\n'));
    setBanner(
      ok
        ? { type: 'ok', text: `Đã copy ${pendingList.length} dòng của bảng Phiếu lệnh chưa sản xuất` }
        : { type: 'err', text: 'Không copy được vào clipboard' }
    );
    focusScanBox();
  };

  // Xuất Excel TOÀN BỘ dữ liệu bảng Lịch sử in phiếu, không phụ thuộc bộ lọc hay phân trang màn hình.
  const handleExportExcel = async () => {
    if (exporting) return;
    if (Platform.OS !== 'web') {
      setBanner({ type: 'err', text: 'Xuất Excel chỉ hỗ trợ trên bản web' });
      return;
    }

    setExporting(true);
    setBanner({ type: 'idle', text: 'Đang xuất Excel toàn bộ Lịch sử in phiếu...' });
    try {
      const res = await authenticatedFetch(`${API_URL}?all=1`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ type: 'err', text: data.error || 'Không lấy được dữ liệu để xuất Excel' });
        return;
      }

      const allHistory: HistoryItem[] = Array.isArray(data.history) ? data.history : [];

      const XLSX = await import('xlsx');
      const wb = XLSX.utils.book_new();

      const aoa: (string | number)[][] = [
        ['STT', 'Mã QR', 'Số lượng', 'Ngày giờ quét'],
        ...allHistory.map((r, i) => [
          i + 1,
          r.qr_code ?? '',
          r.quantity ?? 0,
          r.scanned_at ?? '',
        ]),
      ];
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      ws['!cols'] = [{ wch: 7 }, { wch: 40 }, { wch: 12 }, { wch: 20 }];
      XLSX.utils.book_append_sheet(wb, ws, 'Lịch sử in phiếu');

      const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const blob = new Blob([out], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const href = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = href;
      a.download = `lich-su-in-phieu_${fileStamp()}.xlsx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(href), 2000);

      setBanner({
        type: 'ok',
        text: `Đã xuất Excel toàn bộ Lịch sử in phiếu: ${allHistory.length} dòng`,
      });
    } catch {
      setBanner({
        type: 'err',
        text: 'Xuất Excel thất bại (kiểm tra đã cài thư viện xlsx: npm i xlsx)',
      });
    } finally {
      setExporting(false);
      focusScanBox();
    }
  };

  const historyMeta = hasHistoryFilter
    ? `Đã tải ${historyList.length}/${meta.historyMatchTotal} kết quả · Tổng lịch sử ${meta.historyTotal}`
    : meta.historyTotal > historyList.length
    ? `Hiển thị ${historyList.length} mới nhất / ${meta.historyTotal} dòng`
    : `${historyList.length} dòng`;

  const pendingMeta =
    (hasPendingFilter
      ? `Đang hiển thị ${pendingList.length}/${meta.pendingMatchTotal} kết quả · Tổng phiếu ${meta.pendingTotal}`
      : `${pendingList.length} phiếu đang chờ sản xuất`) +
    ` • ${meta.overdueTotal} quá hạn (> ${OVERDUE_DAYS} ngày)`;

  return (
    <View style={[styles.container, isMobileLayout && styles.containerMobile]}>
      <Text style={[styles.heading, isMobileLayout && styles.mobileHeading]}>
        Lệnh sản xuất — Sản Xuất - Cắt ép
      </Text>

      {/* Thanh Scan QR + nút xuất Excel + Panel thông báo cố định */}
      <View style={[styles.topCard, isMobileLayout && styles.topCardMobile]}>
        <View style={styles.topRow}>
          <View style={[styles.scanBox, isMobileLayout && styles.scanBoxMobile]}>
            <Text style={styles.label}>Scan mã QR (Nhấn Enter để lưu):</Text>
            <TextInput
              ref={scanInputRef}
              style={styles.scanInput}
              value={qrInput}
              onChangeText={setQrInput}
              onSubmitEditing={handleScanSubmit}
              placeholder="Quét hoặc nhập mã QR rồi nhấn Enter..."
              placeholderTextColor="#94a3b8"
              autoFocus
              blurOnSubmit={false}
              editable={!submittingScan && permissions.add}
            />
            {!permissions.add && (
              <Text style={styles.permissionHint}>Tài khoản chỉ xem; chưa được cấp quyền quét/thêm.</Text>
            )}
          </View>

        </View>

        <View
          style={[
            styles.banner,
            banner.type === 'ok'
              ? styles.bannerOk
              : banner.type === 'err'
              ? styles.bannerErr
              : styles.bannerIdle,
          ]}
        >
          <Text
            numberOfLines={1}
            style={[
              styles.bannerText,
              banner.type === 'ok'
                ? styles.bannerTextOk
                : banner.type === 'err'
                ? styles.bannerTextErr
                : styles.bannerTextIdle,
            ]}
          >
            {banner.text}
          </Text>
        </View>
      </View>

      {!isMobileLayout ? (
      <View style={styles.splitGrid}>
        <View style={styles.historyPane}>
          <View style={styles.paneHeader}>
            <View style={styles.paneTitleRow}>
              <Text style={styles.paneTitle}>Lịch sử in phiếu</Text>
              <Pressable
                onPress={handleCopyHistory}
                style={({ pressed }) => [styles.btn, styles.btnSmall, pressed && styles.btnPressed]}
              >
                <Text style={styles.btnTextSmall}>Copy bảng</Text>
              </Pressable>
              <Pressable
                onPress={handleExportExcel}
                disabled={exporting}
                style={({ pressed }) => [
                  styles.btn,
                  styles.btnSmall,
                  styles.btnGreen,
                  (pressed || exporting) && styles.btnPressed,
                ]}
              >
                <Text style={styles.btnTextSmall}>
                  {exporting ? 'Đang xuất...' : 'Xuất Excel'}
                </Text>
              </Pressable>
            </View>
            <Text style={styles.paneMeta}>{historyMeta}</Text>
            <Text style={styles.quantitySummary}>
              Tổng số lượng {hasHistoryFilter ? 'theo điều kiện' : 'toàn bảng'}:{' '}
              {formatQuantity(meta.historyQuantityTotal)}
            </Text>
          </View>
          <TextInput
            style={styles.tableSearchInput}
            value={historyFilter}
            onChangeText={setHistoryFilter}
            placeholder="Tìm trong toàn bộ Lịch sử (mã QR, ngày giờ quét)..."
            placeholderTextColor="#94a3b8"
          />
          <FlatList
            data={historyList}
            style={styles.webList}
            keyExtractor={(item) => String(item.id)}
            renderItem={({ item }) => (
              <MobileHistoryCard
                row={item}
                deleting={deletingId === item.id}
                canDelete={permissions.delete}
                canDeleteOld={permissions.deleteOld}
                currentMonth={currentMonth}
                onDelete={handleDeleteHistoryItem}
              />
            )}
            contentContainerStyle={styles.webListContent}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={
              <Text style={styles.mobileEmpty}>
                {hasHistoryFilter
                  ? 'Không có dòng nào khớp ô tìm kiếm'
                  : 'Chưa có dữ liệu lịch sử in phiếu'}
              </Text>
            }
            ListFooterComponent={
              historyHasMore ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={loadingHistoryMore}
                  onPress={loadMoreHistory}
                  style={({ pressed }) => [styles.loadMoreButton, pressed && styles.btnPressed]}
                >
                  {loadingHistoryMore ? (
                    <ActivityIndicator color="#2563eb" />
                  ) : (
                    <Text style={styles.loadMoreText}>Tải thêm lịch sử</Text>
                  )}
                </Pressable>
              ) : undefined
            }
          />
        </View>

        <View style={styles.pendingPane}>
          <View style={styles.paneHeader}>
            <View style={styles.paneTitleRow}>
              <Text style={styles.paneTitle}>Phiếu lệnh chưa sản xuất</Text>
              <Pressable
                onPress={handleCopyPending}
                style={({ pressed }) => [styles.btn, styles.btnSmall, pressed && styles.btnPressed]}
              >
                <Text style={styles.btnTextSmall}>Copy bảng</Text>
              </Pressable>
            </View>
            <Text style={styles.paneMeta}>{pendingMeta}</Text>
            <Text style={styles.quantitySummary}>
              Tổng số lượng {hasPendingFilter ? 'theo điều kiện' : 'toàn bảng'}:{' '}
              {formatQuantity(meta.pendingQuantityTotal)}
            </Text>
          </View>
          <TextInput
            style={styles.tableSearchInput}
            value={mobilePendingFilter}
            onChangeText={setMobilePendingFilter}
            placeholder="Tìm nhanh trên mọi trường..."
            placeholderTextColor="#94a3b8"
          />
          <View style={styles.filterRow}>
            {PENDING_COLUMNS.map((column) => (
              <View key={column.key} style={styles.filterFieldInline}>
                <Text numberOfLines={1} style={styles.filterLabelInline}>
                  {column.shortLabel}
                </Text>
                <TextInput
                  accessibilityLabel={`Lọc theo ${column.label}`}
                  style={styles.filterInputInline}
                  value={pendingFilters[column.key]}
                  onChangeText={(value) => setPendingTextFilter(column.key, value)}
                  placeholder="Tất cả"
                  placeholderTextColor="#94a3b8"
                  returnKeyType="search"
                />
              </View>
            ))}
          </View>
          <View style={styles.mobileTimeFilters}>
            {(
              [
                ['all', 'Tất cả'],
                ['overdue', 'Quá hạn'],
                ['normal', 'Bình thường'],
              ] as const
            ).map(([value, label]) => (
              <Pressable
                key={value}
                accessibilityRole="button"
                accessibilityState={{ selected: pendingFilters.time === value }}
                onPress={() => setPendingTimeFilter(value)}
                style={[
                  styles.mobileTimeChip,
                  pendingFilters.time === value && styles.mobileTimeChipActive,
                ]}
              >
                <Text
                  style={[
                    styles.mobileTimeChipText,
                    pendingFilters.time === value && styles.mobileTimeChipTextActive,
                  ]}
                >
                  {label}
                </Text>
              </Pressable>
            ))}
            {hasPendingFilter && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Xóa tất cả điều kiện lọc phiếu chưa sản xuất"
                onPress={() => {
                  setMobilePendingFilter('');
                  setPendingFilters(EMPTY_FILTERS);
                }}
                style={({ pressed }) => [
                  styles.clearFiltersButton,
                  pressed && styles.btnPressed,
                ]}
              >
                <Text style={styles.clearFiltersIcon}>×</Text>
                <Text style={styles.clearFiltersText}>Xóa lọc</Text>
              </Pressable>
            )}
          </View>
          <View style={styles.pendingTableHeader}>
            <Text numberOfLines={1} style={[styles.pendingQrColumn, styles.pendingTableHeading]}>
              Mã QR
            </Text>
            <Text numberOfLines={1} style={[styles.pendingProductColumn, styles.pendingTableHeading]}>
              Sản phẩm
            </Text>
            <Text numberOfLines={1} style={[styles.pendingWireColumn, styles.pendingTableHeading]}>
              Dây điện
            </Text>
            <Text numberOfLines={1} style={[styles.pendingPartColumn, styles.pendingTableHeading]}>
              Term. A
            </Text>
            <Text numberOfLines={1} style={[styles.pendingPartColumn, styles.pendingTableHeading]}>
              Seal A
            </Text>
            <Text numberOfLines={1} style={[styles.pendingPartColumn, styles.pendingTableHeading]}>
              Term. B
            </Text>
            <Text numberOfLines={1} style={[styles.pendingPartColumn, styles.pendingTableHeading]}>
              Seal B
            </Text>
            <Text numberOfLines={1} style={[styles.pendingGcColumn, styles.pendingTableHeading]}>
              Gia công
            </Text>
            <Text
              numberOfLines={1}
              style={[styles.pendingStatusColumn, styles.pendingTableHeading]}
            >
              Trạng thái
            </Text>
          </View>
          <FlatList
            data={pendingList}
            style={styles.webList}
            keyExtractor={(item) => String(item.id)}
            renderItem={({ item }) => (
              <PendingTableRow row={item} overdue={isOverdue(item.scanned_at, nowMs)} />
            )}
            contentContainerStyle={styles.pendingTableListContent}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={
              <Text style={styles.mobileEmpty}>
                {hasPendingFilter
                  ? 'Không có phiếu nào khớp bộ lọc'
                  : 'Chưa có phiếu lệnh chưa sản xuất'}
              </Text>
            }
          />
        </View>
      </View>
      ) : (
        <View style={styles.mobileContent}>
          <View style={styles.mobileTabs}>
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: mobileTab === 'pending' }}
              onPress={() => setMobileTab('pending')}
              style={[styles.mobileTab, mobileTab === 'pending' && styles.mobileTabActive]}
            >
              <Text
                style={[
                  styles.mobileTabText,
                  mobileTab === 'pending' && styles.mobileTabTextActive,
                ]}
              >
                Phiếu chờ ({meta.pendingTotal})
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: mobileTab === 'history' }}
              onPress={() => setMobileTab('history')}
              style={[styles.mobileTab, mobileTab === 'history' && styles.mobileTabActive]}
            >
              <Text
                style={[
                  styles.mobileTabText,
                  mobileTab === 'history' && styles.mobileTabTextActive,
                ]}
              >
                Lịch sử ({meta.historyTotal})
              </Text>
            </Pressable>
          </View>

          <TextInput
            style={styles.mobileSearch}
            value={mobileTab === 'history' ? historyFilter : mobilePendingFilter}
            onChangeText={
              mobileTab === 'history' ? setHistoryFilter : setMobilePendingFilter
            }
            placeholder={
              mobileTab === 'history'
                ? 'Tìm mã QR hoặc thời gian quét...'
                : 'Tìm nhanh trên mọi trường...'
            }
            placeholderTextColor="#94a3b8"
            returnKeyType="search"
          />

          {mobileTab === 'pending' && (
            <View style={styles.mobileFilterSection}>
              <View style={styles.mobileTimeFilters}>
                {(
                  [
                    ['all', 'Tất cả'],
                    ['overdue', 'Quá hạn'],
                    ['normal', 'Bình thường'],
                  ] as const
                ).map(([value, label]) => (
                  <Pressable
                    key={value}
                    accessibilityRole="button"
                    accessibilityState={{ selected: pendingFilters.time === value }}
                    onPress={() => setPendingTimeFilter(value)}
                    style={[
                      styles.mobileTimeChip,
                      pendingFilters.time === value && styles.mobileTimeChipActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.mobileTimeChipText,
                        pendingFilters.time === value && styles.mobileTimeChipTextActive,
                      ]}
                    >
                      {label}
                    </Text>
                  </Pressable>
                ))}
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: showPendingFilters }}
                  onPress={() => setShowPendingFilters((shown) => !shown)}
                  style={styles.mobileFilterToggle}
                >
                  <Text style={styles.mobileClearFilterText}>
                    {showPendingFilters ? 'Ẩn bộ lọc' : 'Lọc theo từng trường'}
                  </Text>
                </Pressable>
              </View>
              {showPendingFilters && (
                <View style={styles.filterGrid}>
                  {PENDING_COLUMNS.map((column) => (
                    <View key={column.key} style={styles.filterField}>
                      <Text style={styles.filterLabel}>{column.label}</Text>
                      <TextInput
                        accessibilityLabel={`Lọc theo ${column.label}`}
                        style={styles.filterInput}
                        value={pendingFilters[column.key]}
                        onChangeText={(value) => setPendingTextFilter(column.key, value)}
                        placeholder="Tất cả"
                        placeholderTextColor="#94a3b8"
                        returnKeyType="search"
                      />
                    </View>
                  ))}
                </View>
              )}
            </View>
          )}

          {mobileTab === 'pending' && hasPendingFilter && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Xóa tất cả điều kiện lọc phiếu chưa sản xuất"
              onPress={() => {
                setMobilePendingFilter('');
                setPendingFilters(EMPTY_FILTERS);
              }}
              style={({ pressed }) => [
                styles.clearFiltersButton,
                pressed && styles.btnPressed,
              ]}
            >
              <Text style={styles.clearFiltersIcon}>×</Text>
              <Text style={styles.clearFiltersText}>Xóa lọc</Text>
            </Pressable>
          )}

          <Text style={styles.mobileListMeta}>
            {mobileTab === 'history'
              ? `${historyMeta} · Tổng SL: ${formatQuantity(meta.historyQuantityTotal)}`
              : `${pendingMeta} · Tổng SL: ${formatQuantity(meta.pendingQuantityTotal)}`}
          </Text>

          {mobileTab === 'history' ? (
            <FlatList
              data={historyList}
              keyExtractor={(item) => String(item.id)}
              renderItem={({ item }) => (
                <MobileHistoryCard
                  row={item}
                  deleting={deletingId === item.id}
                  canDelete={permissions.delete}
                  canDeleteOld={permissions.deleteOld}
                  currentMonth={currentMonth}
                  onDelete={handleDeleteHistoryItem}
                />
              )}
              contentContainerStyle={styles.mobileListContent}
              keyboardShouldPersistTaps="handled"
              ListEmptyComponent={
                <Text style={styles.mobileEmpty}>
                  {hasHistoryFilter
                    ? 'Không có kết quả phù hợp.'
                    : 'Chưa có dữ liệu lịch sử in phiếu.'}
                </Text>
              }
              ListFooterComponent={
                historyHasMore ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={loadingHistoryMore}
                    onPress={loadMoreHistory}
                    style={({ pressed }) => [
                      styles.loadMoreButton,
                      pressed && styles.btnPressed,
                    ]}
                  >
                    {loadingHistoryMore ? (
                      <ActivityIndicator color="#2563eb" />
                    ) : (
                      <Text style={styles.loadMoreText}>Tải thêm lịch sử</Text>
                    )}
                  </Pressable>
                ) : undefined
              }
            />
          ) : (
            <FlatList
              data={pendingList}
              keyExtractor={(item) => String(item.id)}
              renderItem={({ item }) => (
                <MobilePendingCard
                  row={item}
                  overdue={isOverdue(item.scanned_at, nowMs)}
                />
              )}
              contentContainerStyle={styles.mobileListContent}
              keyboardShouldPersistTaps="handled"
              ListEmptyComponent={
                <Text style={styles.mobileEmpty}>
                  {hasPendingFilter
                    ? 'Không có phiếu nào khớp bộ lọc.'
                    : 'Chưa có phiếu lệnh chờ sản xuất.'}
                </Text>
              }
            />
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 10,
    gap: 12,
  },
  containerMobile: {
    padding: 12,
    gap: 10,
  },
  heading: {
    fontSize: 22,
    fontWeight: '700',
    color: '#0f172a',
  },
  mobileHeading: {
    fontSize: 18,
  },
  topCardMobile: {
    padding: 10,
  },
  topCard: {
    backgroundColor: '#ffffff',
    borderRadius: 10,
    padding: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    gap: 10,
  },
  topRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    alignItems: 'flex-end',
  },
  scanBox: {
    flex: 1,
    minWidth: 280,
    gap: 5,
  },
  scanBoxMobile: {
    minWidth: 0,
  },
  exportBox: {
    gap: 5,
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0f172a',
  },
  permissionHint: {
    color: '#64748b',
    fontSize: 11,
  },
  scanInput: {
    borderWidth: 2,
    borderColor: '#2563eb',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    fontWeight: '600',
    backgroundColor: '#eff6ff',
    color: '#0f172a',
  },
  tableSearchInput: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 12,
    backgroundColor: '#ffffff',
    color: '#0f172a',
  },
  btn: {
    backgroundColor: '#2563eb',
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnGreen: {
    backgroundColor: '#16a34a',
  },
  btnSmall: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
  },
  btnPressed: {
    opacity: 0.7,
  },
  btnText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
  btnTextSmall: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '700',
  },
  banner: {
    height: 42,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
  },
  bannerIdle: {
    backgroundColor: '#f8fafc',
    borderColor: '#e2e8f0',
  },
  bannerOk: {
    backgroundColor: '#dcfce7',
    borderColor: '#86efac',
  },
  bannerErr: {
    backgroundColor: '#fee2e2',
    borderColor: '#fca5a5',
  },
  bannerText: {
    fontSize: 13,
    fontWeight: '600',
  },
  bannerTextIdle: {
    color: '#64748b',
  },
  bannerTextOk: {
    color: '#166534',
  },
  bannerTextErr: {
    color: '#991b1b',
  },
  splitGrid: {
    flex: 1,
    minHeight: 0,
    flexDirection: 'row',
    gap: 12,
    alignItems: 'stretch',
  },
  historyPane: {
    flex: 1,
    minHeight: 0,
    minWidth: 280,
    maxWidth: 410,
    backgroundColor: '#ffffff',
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    gap: 8,
  },
  pendingPane: {
    flex: 2,
    minWidth: 0,
    minHeight: 0,
    backgroundColor: '#ffffff',
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    gap: 8,
  },
  paneHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 6,
  },
  paneTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  paneTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0f172a',
  },
  paneMeta: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748b',
  },
  quantitySummary: {
    color: '#0f766e',
    fontSize: 13,
    fontWeight: '700',
  },
  filterGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  filterRow: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    gap: 5,
  },
  filterField: {
    flexGrow: 1,
    flexBasis: '30%',
    minWidth: 105,
    gap: 3,
  },
  filterFieldInline: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  filterLabel: {
    color: '#475569',
    fontSize: 10,
    fontWeight: '700',
  },
  filterLabelInline: {
    color: '#475569',
    fontSize: 9,
    fontWeight: '700',
  },
  filterInput: {
    minHeight: 36,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 7,
    paddingHorizontal: 8,
    fontSize: 12,
    color: '#0f172a',
    backgroundColor: '#ffffff',
  },
  filterInputInline: {
    minHeight: 32,
    minWidth: 0,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 6,
    paddingHorizontal: 4,
    fontSize: 10,
    color: '#0f172a',
    backgroundColor: '#ffffff',
  },
  webList: {
    flex: 1,
    minHeight: 0,
  },
  webListContent: {
    gap: 8,
    paddingBottom: 12,
  },
  pendingTableHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 4,
    paddingVertical: 7,
    borderBottomWidth: 1,
    borderBottomColor: '#cbd5e1',
    backgroundColor: '#f8fafc',
  },
  pendingTableHeading: {
    minWidth: 0,
    color: '#475569',
    fontSize: 9,
    fontWeight: '700',
  },
  pendingTableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 46,
    paddingHorizontal: 4,
    paddingVertical: 5,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
    backgroundColor: '#ffffff',
  },
  pendingTableRowOverdue: {
    backgroundColor: OVERDUE_BG,
  },
  pendingTableListContent: {
    paddingBottom: 12,
  },
  pendingQrColumn: {
    flex: 1.8,
    minWidth: 0,
  },
  pendingProductColumn: {
    flex: 1.2,
    minWidth: 0,
  },
  pendingWireColumn: {
    flex: 0.9,
    minWidth: 0,
  },
  pendingPartColumn: {
    flex: 0.75,
    minWidth: 0,
  },
  pendingGcColumn: {
    flex: 0.9,
    minWidth: 0,
  },
  pendingStatusColumn: {
    width: 62,
    flexShrink: 0,
  },
  pendingCell: {
    color: '#334155',
    fontSize: 10,
  },
  pendingCellStrong: {
    color: '#0f172a',
    fontSize: 10,
    fontWeight: '700',
  },
  pendingCellSubtle: {
    color: '#64748b',
    fontSize: 9,
  },
  pendingCellStatus: {
    color: '#475569',
    fontSize: 9,
    fontWeight: '700',
  },
  mobileContent: {
    flex: 1,
    minHeight: 0,
    gap: 8,
  },
  mobileTabs: {
    flexDirection: 'row',
    borderRadius: 9,
    padding: 3,
    backgroundColor: '#e2e8f0',
    gap: 4,
  },
  mobileTab: {
    flex: 1,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 7,
    paddingHorizontal: 6,
  },
  mobileTabActive: {
    backgroundColor: '#ffffff',
  },
  mobileTabText: {
    color: '#475569',
    fontSize: 13,
    fontWeight: '600',
  },
  mobileTabTextActive: {
    color: '#1d4ed8',
    fontWeight: '700',
  },
  mobileSearch: {
    minHeight: 42,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    paddingHorizontal: 11,
    fontSize: 14,
    color: '#0f172a',
    backgroundColor: '#ffffff',
  },
  mobileClearFilterText: {
    color: '#2563eb',
    fontSize: 12,
    fontWeight: '600',
  },
  clearFiltersButton: {
    minHeight: 34,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    alignSelf: 'flex-start',
    paddingHorizontal: 11,
    borderWidth: 1,
    borderColor: '#fecdd3',
    borderRadius: 9,
    backgroundColor: '#fff1f2',
  },
  clearFiltersIcon: {
    color: '#be123c',
    fontSize: 16,
    fontWeight: '700',
    lineHeight: 18,
  },
  clearFiltersText: {
    color: '#be123c',
    fontSize: 12,
    fontWeight: '700',
  },
  mobileFilterToggle: {
    minHeight: 34,
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  mobileFilterSection: {
    gap: 8,
  },
  mobileTimeFilters: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  mobileTimeChip: {
    minHeight: 34,
    justifyContent: 'center',
    paddingHorizontal: 11,
    borderRadius: 18,
    backgroundColor: '#e2e8f0',
  },
  mobileTimeChipActive: {
    backgroundColor: '#dbeafe',
  },
  mobileTimeChipText: {
    color: '#475569',
    fontSize: 11,
    fontWeight: '600',
  },
  mobileTimeChipTextActive: {
    color: '#1d4ed8',
    fontWeight: '700',
  },
  mobileListMeta: {
    color: '#64748b',
    fontSize: 11,
    fontWeight: '600',
  },
  mobileListContent: {
    paddingBottom: 16,
    gap: 8,
  },
  mobileEmpty: {
    paddingVertical: 28,
    color: '#64748b',
    textAlign: 'center',
    fontSize: 14,
  },
  mobileCard: {
    padding: 12,
    gap: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    backgroundColor: '#ffffff',
  },
  mobileOverdueCard: {
    borderColor: '#fca5a5',
    backgroundColor: OVERDUE_BG,
  },
  mobileCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  mobileQr: {
    flex: 1,
    color: '#0f172a',
    fontSize: 14,
    fontWeight: '700',
  },
  mobileStatus: {
    color: '#64748b',
    fontSize: 10,
    fontWeight: '700',
  },
  mobileOverdueText: {
    color: '#b91c1c',
  },
  mobileProduct: {
    color: '#0f172a',
    fontSize: 14,
    fontWeight: '600',
  },
  mobileDetails: {
    gap: 5,
  },
  mobilePartRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
    alignItems: 'center',
  },
  mobileDetail: {
    color: '#475569',
    fontSize: 12,
  },
  mobilePartValue: {
    fontSize: 12,
    fontWeight: '700',
    marginRight: 5,
    flexShrink: 1,
  },
  mobileSubtle: {
    color: '#64748b',
    fontSize: 11,
  },
  mobileDeleteButton: {
    minHeight: 34,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 7,
    backgroundColor: '#ef4444',
  },
  mobileDeleteText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '700',
  },
  mobileDeleteLocked: {
    backgroundColor: '#94a3b8',
  },
  loadMoreButton: {
    minHeight: 42,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#bfdbfe',
    borderRadius: 8,
    backgroundColor: '#eff6ff',
  },
  loadMoreText: {
    color: '#1d4ed8',
    fontSize: 13,
    fontWeight: '700',
  },
});
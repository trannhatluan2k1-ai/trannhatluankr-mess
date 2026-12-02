import React, { useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    Platform,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import * as XLSX from 'xlsx';

type MaterialRow = {
  id?: number;
  ma_key: string;
  name: string;
};

type CheckType = 'ok' | 'near' | 'bad';
type CheckFilter = 'all' | CheckType;

type CheckResultItem = {
  stt: number;
  raw: string;
  item: MaterialRow | null;
  type: CheckType;
  label: string;
};

type ActionTab = 'export' | 'add' | 'update' | 'check' | 'delete';
type AddMode = 'auto' | 'manual';

const PAGE_SIZE = 500;
const BIG_PASTE = 5000;
const CHUNK_SIZE = 20000;

function escapeCsvCell(val: any): string {
  const s = String(val ?? '');
  if (s.includes('"') || s.includes(',') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function cleanVal(val: any): string {
  let s = String(val ?? '').trim();
  if (s.startsWith("'")) s = s.slice(1).trim();
  return s;
}

function norm(s: any): string {
  return String(s == null ? '' : s).trim().toLowerCase();
}

function parsePasted(text: string): string[] {
  return text
    .split(/[\t\r\n]+/)
    .map((s) => s.trim().replace(/^"+|"+$/g, '').trim())
    .filter((s) => s !== '');
}

function buildMaterialIndex(allMaterials: MaterialRow[]) {
  const byKey = new Map<string, MaterialRow>();
  const byName = new Map<string, MaterialRow>();
  const lenSet = new Set<number>();

  for (const x of allMaterials) {
    const k = norm(x.ma_key);
    const n = norm(x.name);
    if (k && !byKey.has(k)) byKey.set(k, x);
    if (n && !byName.has(n)) byName.set(n, x);
    if (k.length >= 2) lenSet.add(k.length);
  }

  const lens = Array.from(lenSet).sort((a, b) => b - a);
  return { byKey, byName, lens };
}

function findMaterialMatch(
  raw: string,
  idx: ReturnType<typeof buildMaterialIndex>
): { item: MaterialRow | null; type: CheckType; label: string } {
  const v = norm(raw);
  if (!v) return { item: null, type: 'bad', label: 'Chưa có key' };

  let it = idx.byKey.get(v);
  if (it) return { item: it, type: 'ok', label: 'Khớp Key' };

  it = idx.byName.get(v);
  if (it) return { item: it, type: 'ok', label: 'Khớp Tên' };

  const firstPart = norm(raw.split('/')[0]);
  if (firstPart && firstPart !== v) {
    it = idx.byKey.get(firstPart) || idx.byName.get(firstPart);
    if (it) return { item: it, type: 'ok', label: 'Khớp phần đầu' };
  }

  for (const len of idx.lens) {
    if (len > v.length) continue;
    for (let i = 0; i + len <= v.length; i++) {
      it = idx.byKey.get(v.substr(i, len));
      if (it) return { item: it, type: 'near', label: 'Chứa Key' };
    }
  }

  return { item: null, type: 'bad', label: 'Chưa có key' };
}

export default function MaterialPanel() {
  const [action, setAction] = useState<ActionTab>('update');
  const [addMode, setAddMode] = useState<AddMode>('auto');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Thêm thủ công (2 ô: Key, name)
  const [newKey, setNewKey] = useState('');
  const [newName, setNewName] = useState('');
  const [savingAdd, setSavingAdd] = useState(false);

  // Thêm tự động từ Excel theo sheet
  const [workbook, setWorkbook] = useState<XLSX.WorkBook | null>(null);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [selectedSheet, setSelectedSheet] = useState('');
  const [excelFileName, setExcelFileName] = useState('');
  const [parsedItems, setParsedItems] = useState<MaterialRow[]>([]);
  const [uploadingExcel, setUploadingExcel] = useState(false);

  // Cập nhật theo Key / name
  const [searchQuery, setSearchQuery] = useState('');
  const [editRows, setEditRows] = useState<MaterialRow[]>([]);
  const [loadingRows, setLoadingRows] = useState(false);
  const [savingUpdate, setSavingUpdate] = useState(false);

  // Check data (tối ưu cho số lượng lớn như 80.000 dòng)
  const bulkInputRef = useRef<HTMLTextAreaElement | null>(null);
  const pastedItemsRef = useRef<string[]>([]);
  const checkTokenRef = useRef<number>(0);
  const [nativeBulkText, setNativeBulkText] = useState('');
  const [checkingBulk, setCheckingBulk] = useState(false);
  const [checkResults, setCheckResults] = useState<CheckResultItem[]>([]);
  const [checkFilter, setCheckFilter] = useState<CheckFilter>('all');
  const [checkPage, setCheckPage] = useState(0);

  // Xóa toàn bộ
  const [deletingAll, setDeletingAll] = useState(false);

  const notify = (title: string, message: string) => {
    if (Platform.OS === 'web') {
      alert(`${title}: ${message}`);
    } else {
      Alert.alert(title, message);
    }
  };

  const copyToClipboard = (text: string, okMsg: string) => {
    if (Platform.OS === 'web' && navigator.clipboard && window.isSecureContext) {
      navigator.clipboard
        .writeText(text)
        .then(() => notify('Đã copy', okMsg))
        .catch(() => notify('Lỗi', 'Không thể copy vào clipboard'));
    }
  };

  const fetchMaterials = async (qText = '') => {
    const trimmed = qText.trim();
    if (!trimmed) {
      setEditRows([]);
      setStatusMsg('Nhập Key hoặc tên vật tư rồi bấm "Tìm kiếm".');
      return;
    }

    setLoadingRows(true);
    setStatusMsg(null);
    try {
      const res = await fetch(
        `/api/san-xuat-cat-ep/vat-tu?q=${encodeURIComponent(trimmed)}`
      );
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg(data.error || 'Lỗi tải dữ liệu vật tư');
        return;
      }
      const rows: MaterialRow[] = (data.rows || []).map((r: any) => ({
        id: r.id,
        ma_key: String(r.ma_key ?? ''),
        name: String(r.name ?? ''),
      }));
      setEditRows(rows);
      setStatusMsg(`Tìm thấy ${rows.length} dòng khớp "${trimmed}"`);
    } catch {
      setStatusMsg('Lỗi kết nối tới máy chủ');
    } finally {
      setLoadingRows(false);
    }
  };

  const readBulkItems = (): string[] => {
    if (Platform.OS === 'web' && bulkInputRef.current) {
      const rawText = bulkInputRef.current.value;
      if (rawText.trim()) {
        const parsed = parsePasted(rawText);
        pastedItemsRef.current = parsed;
        if (parsed.length > BIG_PASTE) {
          bulkInputRef.current.value = '';
          bulkInputRef.current.placeholder = `Đã nạp ${parsed.length.toLocaleString('vi-VN')} dòng. Dán tiếp để thay thế, hoặc bấm Xóa.`;
        }
      }
    } else if (nativeBulkText.trim()) {
      pastedItemsRef.current = parsePasted(nativeBulkText);
    }
    return pastedItemsRef.current;
  };

  const handleRunCheck = async () => {
    const items = readBulkItems();
    const token = ++checkTokenRef.current;

    if (items.length === 0) {
      setCheckResults([]);
      setStatusMsg('Dán danh sách mã/tên từ Excel vào ô kiểm tra rồi bấm "Kiểm tra".');
      return;
    }

    setCheckingBulk(true);
    setStatusMsg(
      `Đang tải danh mục để kiểm tra ${items.length.toLocaleString('vi-VN')} dòng...`
    );

    try {
      const res = await fetch('/api/san-xuat-cat-ep/vat-tu');
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg(data.error || 'Không tải được danh mục vật tư để đối chiếu');
        return;
      }
      if (token !== checkTokenRef.current) return;

      const catalog: MaterialRow[] = (data.rows || []).map((r: any) => ({
        id: r.id,
        ma_key: String(r.ma_key ?? ''),
        name: String(r.name ?? ''),
      }));

      const idx = buildMaterialIndex(catalog);
      const cache = new Map<string, ReturnType<typeof findMaterialMatch>>();
      const n = items.length;
      const results: CheckResultItem[] = new Array(n);

      for (let i = 0; i < n; i++) {
        const raw = items[i];
        let m = cache.get(raw);
        if (!m) {
          m = findMaterialMatch(raw, idx);
          cache.set(raw, m);
        }
        results[i] = {
          stt: i + 1,
          raw,
          item: m.item,
          type: m.type,
          label: m.label,
        };

        if (i % CHUNK_SIZE === CHUNK_SIZE - 1) {
          setStatusMsg(
            `Đang kiểm tra ${(i + 1).toLocaleString('vi-VN')} / ${n.toLocaleString('vi-VN')}...`
          );
          await new Promise((r) => setTimeout(r, 0));
          if (token !== checkTokenRef.current) return;
        }
      }

      if (token !== checkTokenRef.current) return;

      setCheckResults(results);
      setCheckFilter('all');
      setCheckPage(0);

      const missingCount = results.filter((r) => r.type === 'bad').length;
      setStatusMsg(
        `Đã kiểm tra ${n.toLocaleString('vi-VN')} dòng — Chưa có key: ${missingCount.toLocaleString('vi-VN')}`
      );
    } catch {
      setStatusMsg('Lỗi kết nối khi kiểm tra dữ liệu vật tư');
    } finally {
      if (token === checkTokenRef.current) {
        setCheckingBulk(false);
      }
    }
  };

  const handleClearCheck = () => {
    checkTokenRef.current += 1;
    pastedItemsRef.current = [];
    setNativeBulkText('');
    if (Platform.OS === 'web' && bulkInputRef.current) {
      bulkInputRef.current.value = '';
      bulkInputRef.current.placeholder = 'Dán dữ liệu từ Excel vào đây (Ctrl+V)...';
    }
    setCheckResults([]);
    setCheckFilter('all');
    setCheckPage(0);
    setStatusMsg(null);
  };

  const handleCopyCheckResults = (onlyMissing: boolean) => {
    if (checkResults.length === 0) {
      notify('Thông báo', 'Chưa có kết quả để copy');
      return;
    }

    if (onlyMissing) {
      const seen = new Set<string>();
      const missing: string[] = [];
      for (const r of checkResults) {
        if (r.type === 'bad' && !seen.has(r.raw)) {
          seen.add(r.raw);
          missing.push(r.raw);
        }
      }
      if (missing.length === 0) {
        notify('Hoàn tất', 'Tất cả dữ liệu đều đã có key trong danh mục');
        return;
      }
      copyToClipboard(missing.join('\n'), `Đã copy ${missing.length} mã chưa có key`);
      return;
    }

    const lines = checkResults.map(
      (r) =>
        `${r.raw}\t${r.item ? r.item.name : 'Chưa có key'}\t${r.item ? r.item.ma_key : ''}\t${r.label}`
    );
    copyToClipboard(lines.join('\n'), 'Đã copy toàn bộ kết quả kiểm tra');
  };

  // 1. Xuất CSV
  const handleExport = async () => {
    setStatusMsg(null);
    try {
      const res = await fetch('/api/san-xuat-cat-ep/vat-tu');
      const data = await res.json();
      if (!res.ok) {
        notify('Lỗi', data.error || 'Không xuất được dữ liệu vật tư');
        return;
      }
      const rows: any[] = data.rows || [];
      const header = 'Key,name';
      const lines = rows.map(
        (r) => `${escapeCsvCell(r.ma_key)},${escapeCsvCell(r.name)}`
      );
      const csv = '\uFEFF' + [header, ...lines].join('\r\n');

      if (Platform.OS === 'web') {
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.setAttribute('download', 'vat_tu.csv');
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        setStatusMsg(`Đã xuất ${rows.length} dòng ra file vat_tu.csv`);
      }
    } catch {
      notify('Lỗi', 'Không thể xuất file vật tư');
    }
  };

  // 2a. Thêm thủ công 1 vật tư
  const handleAddManual = async () => {
    if (!newKey.trim() && !newName.trim()) {
      notify('Thông báo', 'Nhập ít nhất Key hoặc name');
      return;
    }

    setSavingAdd(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/san-xuat-cat-ep/vat-tu', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          item: {
            ma_key: cleanVal(newKey),
            name: cleanVal(newName),
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify('Lỗi', data.error || 'Không thêm được vật tư');
        return;
      }
      setNewKey('');
      setNewName('');
      setStatusMsg('Đã thêm 1 vật tư thành công');
      notify('Thành công', 'Đã thêm dữ liệu vật tư');
    } catch {
      notify('Lỗi', 'Lỗi kết nối khi thêm vật tư');
    } finally {
      setSavingAdd(false);
    }
  };

  // 2b. Thêm tự động từ Excel theo sheet
  const extractSheetRows = (wb: XLSX.WorkBook, sheetName: string): MaterialRow[] => {
    const ws = wb.Sheets[sheetName];
    if (!ws) return [];

    const rawObjects = XLSX.utils.sheet_to_json<Record<string, any>>(ws, {
      defval: '',
      raw: false,
    });

    const mapped: MaterialRow[] = [];
    for (const raw of rawObjects) {
      const lookup: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw)) {
        lookup[String(k || '').trim().toLowerCase()] = cleanVal(v);
      }

      const kVal = lookup['key'] ?? lookup['ma_key'] ?? '';
      const nVal = lookup['name'] ?? lookup['ten'] ?? '';
      if (kVal !== '' || nVal !== '') {
        mapped.push({ ma_key: kVal, name: nVal });
      }
    }
    return mapped;
  };

  const handleExcelChange = async (e: any) => {
    const file: File | undefined = e.target?.files?.[0];
    if (!file) return;

    setStatusMsg(null);
    setExcelFileName(file.name);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const names = wb.SheetNames || [];
      setWorkbook(wb);
      setSheetNames(names);

      const first = names[0] || '';
      setSelectedSheet(first);
      if (first) {
        const rows = extractSheetRows(wb, first);
        setParsedItems(rows);
        setStatusMsg(`Đã đọc "${file.name}" — Sheet "${first}": ${rows.length} dòng hợp lệ`);
      } else {
        setParsedItems([]);
      }
    } catch {
      notify('Lỗi đọc file', 'Không thể đọc file Excel này.');
    }
  };

  const handleSelectSheet = (name: string) => {
    setSelectedSheet(name);
    if (!workbook) return;
    const rows = extractSheetRows(workbook, name);
    setParsedItems(rows);
    setStatusMsg(`Sheet "${name}": ${rows.length} dòng hợp lệ`);
  };

  const handleUploadExcel = async () => {
    if (parsedItems.length === 0) {
      notify('Thông báo', 'Không có dữ liệu hợp lệ trong sheet đã chọn');
      return;
    }

    setUploadingExcel(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/san-xuat-cat-ep/vat-tu', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: parsedItems }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify('Lỗi', data.error || 'Không tải dữ liệu lên được');
        return;
      }
      setStatusMsg(
        `Đã tải lên ${data.count ?? parsedItems.length} dòng từ sheet "${selectedSheet}"`
      );
      notify('Thành công', `Đã thêm ${data.count ?? parsedItems.length} dòng vật tư`);
      setParsedItems([]);
    } catch {
      notify('Lỗi kết nối', 'Không thể gửi dữ liệu lên máy chủ');
    } finally {
      setUploadingExcel(false);
    }
  };

  // 3. Sửa trực tiếp hoặc paste từ Excel trên lưới
  const handleCellChange = (
    rIdx: number,
    field: 'ma_key' | 'name',
    val: string
  ) => {
    setEditRows((prev) =>
      prev.map((r, i) => (i === rIdx ? { ...r, [field]: val } : r))
    );
  };

  const handlePaste = (e: any, startRow: number, startCol: number) => {
    const text: string = e.clipboardData?.getData('text/plain') || '';
    if (!text) return;

    const lines = text
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .split('\n')
      .filter((l) => l.length > 0);

    if (lines.length === 1 && !lines[0].includes('\t')) return;

    e.preventDefault();
    const cols: ('ma_key' | 'name')[] = ['ma_key', 'name'];
    setEditRows((prev) => {
      const next = prev.map((r) => ({ ...r }));
      lines.forEach((line, rOff) => {
        const targetR = startRow + rOff;
        if (targetR >= next.length) return;
        const cells = line.split('\t');
        cells.forEach((cellVal, cOff) => {
          const targetC = startCol + cOff;
          if (targetC < cols.length) {
            next[targetR][cols[targetC]] = cleanVal(cellVal);
          }
        });
      });
      return next;
    });
    setStatusMsg('Đã dán dữ liệu từ Excel — bấm "Lưu cập nhật" để lưu vào DB');
  };

  const handleSaveUpdate = async () => {
    setSavingUpdate(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/san-xuat-cat-ep/vat-tu', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows: editRows }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify('Lỗi', data.error || 'Không lưu được cập nhật');
        return;
      }
      setStatusMsg(`Đã cập nhật ${data.updated ?? editRows.length} dòng vật tư`);
      notify('Thành công', 'Đã lưu cập nhật dữ liệu vật tư');
    } catch {
      notify('Lỗi kết nối', 'Không thể lưu cập nhật');
    } finally {
      setSavingUpdate(false);
    }
  };

  // 4. Xóa toàn bộ
  const handleDeleteAll = async () => {
    const ok =
      Platform.OS === 'web'
        ? window.confirm('Bạn có chắc chắn muốn XÓA TẤT CẢ dữ liệu vật tư không?')
        : true;
    if (!ok) return;

    setDeletingAll(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/san-xuat-cat-ep/vat-tu?all=true', {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) {
        notify('Lỗi', data.error || 'Không xóa được dữ liệu');
        return;
      }
      setEditRows([]);
      setStatusMsg('Đã xóa toàn bộ dữ liệu vật tư');
      notify('Đã xóa', 'Toàn bộ dữ liệu vật tư đã được xóa');
    } catch {
      notify('Lỗi kết nối', 'Không thể xóa dữ liệu');
    } finally {
      setDeletingAll(false);
    }
  };

  const cntOk = checkResults.filter((r) => r.type === 'ok').length;
  const cntNear = checkResults.filter((r) => r.type === 'near').length;
  const cntBad = checkResults.filter((r) => r.type === 'bad').length;

  const filteredCheckList =
    checkFilter === 'all'
      ? checkResults
      : checkResults.filter((r) => r.type === checkFilter);

  const totalCheckPages = Math.max(1, Math.ceil(filteredCheckList.length / PAGE_SIZE));
  const safeCheckPage = Math.min(checkPage, totalCheckPages - 1);
  const checkSlice = filteredCheckList.slice(
    safeCheckPage * PAGE_SIZE,
    safeCheckPage * PAGE_SIZE + PAGE_SIZE
  );

  return (
    <View style={styles.panel}>
      <View style={styles.subBtnRow}>
        <TouchableOpacity
          style={styles.exportBtn}
          onPress={() => {
            setAction('export');
            handleExport();
          }}
        >
          <Text style={styles.exportBtnText}>Xuất file vật tư</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.subBtn, action === 'add' && styles.subBtnActive]}
          onPress={() => {
            setAction('add');
            setStatusMsg(null);
          }}
        >
          <Text style={[styles.subBtnText, action === 'add' && styles.subBtnTextActive]}>
            Thêm data vật tư
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.subBtn, action === 'update' && styles.subBtnActive]}
          onPress={() => {
            setAction('update');
            setStatusMsg(null);
          }}
        >
          <Text style={[styles.subBtnText, action === 'update' && styles.subBtnTextActive]}>
            Cập nhật vật tư
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.subBtn, action === 'check' && styles.subBtnActive]}
          onPress={() => {
            setAction('check');
            setStatusMsg(null);
          }}
        >
          <Text style={[styles.subBtnText, action === 'check' && styles.subBtnTextActive]}>
            Check data
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.deleteBtn}
          onPress={() => {
            setAction('delete');
            handleDeleteAll();
          }}
          disabled={deletingAll}
        >
          <Text style={styles.deleteBtnText}>
            {deletingAll ? 'Đang xóa...' : 'Xóa vật tư'}
          </Text>
        </TouchableOpacity>
      </View>

      {statusMsg && (
        <View style={styles.statusBanner}>
          <Text style={styles.statusText}>{statusMsg}</Text>
        </View>
      )}

      {/* Thêm data vật tư */}
      {action === 'add' && (
        <View style={styles.card}>
          <View style={styles.modeRow}>
            <TouchableOpacity
              style={[styles.modeBtn, addMode === 'auto' && styles.modeBtnActive]}
              onPress={() => {
                setAddMode('auto');
                setStatusMsg(null);
              }}
            >
              <Text style={[styles.modeBtnText, addMode === 'auto' && styles.modeBtnTextActive]}>
                Thêm tự động
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.modeBtn, addMode === 'manual' && styles.modeBtnActive]}
              onPress={() => {
                setAddMode('manual');
                setStatusMsg(null);
              }}
            >
              <Text style={[styles.modeBtnText, addMode === 'manual' && styles.modeBtnTextActive]}>
                Thêm thủ công
              </Text>
            </TouchableOpacity>
          </View>

          {addMode === 'auto' && (
            <View style={{ gap: 12 }}>
              <Text style={styles.cardTitle}>Thêm tự động từ file Excel theo sheet</Text>
              <Text style={styles.helper}>
                Chọn file Excel (.xlsx, .xls, .csv) có cột Key và name, chọn sheet cần tải lên.
              </Text>

              {Platform.OS === 'web' && (
                <View style={styles.pickerRow}>
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleExcelChange}
                    style={{ fontSize: 13 }}
                  />
                  {excelFileName ? <Text style={styles.fileName}>File: {excelFileName}</Text> : null}
                </View>
              )}

              {sheetNames.length > 0 && (
                <View style={{ gap: 6 }}>
                  <Text style={styles.fieldLabel}>Chọn sheet:</Text>
                  <View style={styles.chipsRow}>
                    {sheetNames.map((name) => {
                      const active = name === selectedSheet;
                      return (
                        <TouchableOpacity
                          key={name}
                          style={[styles.chip, active && styles.chipActive]}
                          onPress={() => handleSelectSheet(name)}
                        >
                          <Text style={[styles.chipText, active && styles.chipTextActive]}>
                            {name}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              )}

              <View style={styles.actionBar}>
                <Text style={styles.countText}>
                  Số dòng sẵn sàng tải lên: {parsedItems.length}
                </Text>
                <TouchableOpacity
                  style={[
                    styles.primaryBtn,
                    (uploadingExcel || parsedItems.length === 0) && styles.disabledBtn,
                  ]}
                  onPress={handleUploadExcel}
                  disabled={uploadingExcel || parsedItems.length === 0}
                >
                  <Text style={styles.primaryBtnText}>
                    {uploadingExcel ? 'Đang tải lên...' : 'Tải dữ liệu lên'}
                  </Text>
                </TouchableOpacity>
              </View>

              {Platform.OS === 'web' && parsedItems.length > 0 && (
                <div style={{ width: '100%', overflowX: 'auto', marginTop: 6 }}>
                  <table
                    style={{
                      borderCollapse: 'collapse',
                      width: '100%',
                      fontSize: 12,
                      backgroundColor: '#ffffff',
                    }}
                  >
                    <thead>
                      <tr style={{ backgroundColor: '#334155', color: '#ffffff' }}>
                        <th style={thStyle}>#</th>
                        <th style={thStyle}>Key</th>
                        <th style={thStyle}>name</th>
                      </tr>
                    </thead>
                    <tbody>
                      {parsedItems.slice(0, 20).map((row, idx) => (
                        <tr key={idx}>
                          <td style={idxTdStyle}>{idx + 1}</td>
                          <td style={previewTdStyle}>{row.ma_key}</td>
                          <td style={previewTdStyle}>{row.name}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </View>
          )}

          {addMode === 'manual' && (
            <View style={{ gap: 12 }}>
              <Text style={styles.cardTitle}>Thêm thủ công (Key & name)</Text>
              <View style={styles.formGrid}>
                <View style={styles.fieldBox}>
                  <Text style={styles.fieldLabel}>1. Key</Text>
                  <TextInput
                    style={styles.fieldInput}
                    value={newKey}
                    onChangeText={setNewKey}
                    placeholder="Key"
                  />
                </View>
                <View style={[styles.fieldBox, { flex: 1, minWidth: 260 }]}>
                  <Text style={styles.fieldLabel}>2. name</Text>
                  <TextInput
                    style={styles.fieldInput}
                    value={newName}
                    onChangeText={setNewName}
                    placeholder="name"
                  />
                </View>
              </View>

              <TouchableOpacity
                style={[styles.primaryBtn, savingAdd && styles.disabledBtn]}
                onPress={handleAddManual}
                disabled={savingAdd}
              >
                <Text style={styles.primaryBtnText}>
                  {savingAdd ? 'Đang lưu...' : '+ Thêm vật tư'}
                </Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      )}

      {/* Cập nhật vật tư */}
      {action === 'update' && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Cập nhật dữ liệu vật tư (Tìm theo Key / name)</Text>
          <Text style={styles.helper}>
            Nhập Key hoặc tên vật tư để tìm các dòng tương đồng. Có thể sửa trực tiếp hoặc copy từ Excel và dán (Ctrl+V) vào ô bắt đầu.
          </Text>

          <View style={styles.searchBar}>
            <TextInput
              style={styles.searchInput}
              placeholder="Nhập Key hoặc name..."
              value={searchQuery}
              onChangeText={setSearchQuery}
              onSubmitEditing={() => fetchMaterials(searchQuery)}
            />
            <TouchableOpacity
              style={styles.searchBtn}
              onPress={() => fetchMaterials(searchQuery)}
            >
              <Text style={styles.searchBtnText}>Tìm kiếm</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.saveBtn,
                (savingUpdate || editRows.length === 0) && styles.disabledBtn,
              ]}
              onPress={handleSaveUpdate}
              disabled={savingUpdate || editRows.length === 0}
            >
              <Text style={styles.saveBtnText}>
                {savingUpdate ? 'Đang lưu...' : 'Lưu cập nhật'}
              </Text>
            </TouchableOpacity>
          </View>

          {loadingRows ? (
            <ActivityIndicator size="small" color="#2563eb" style={{ marginVertical: 20 }} />
          ) : Platform.OS === 'web' ? (
            <div style={{ width: '100%', overflowX: 'auto', marginTop: 12 }}>
              <table
                style={{
                  borderCollapse: 'collapse',
                  width: '100%',
                  fontSize: 12,
                  backgroundColor: '#ffffff',
                }}
              >
                <thead>
                  <tr style={{ backgroundColor: '#1e293b', color: '#ffffff' }}>
                    <th style={thStyle}>#</th>
                    <th style={thStyle}>Key</th>
                    <th style={thStyle}>name</th>
                  </tr>
                </thead>
                <tbody>
                  {editRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={3}
                        style={{ padding: 20, textAlign: 'center', color: '#64748b' }}
                      >
                        Chưa có dữ liệu hiển thị
                      </td>
                    </tr>
                  ) : (
                    editRows.map((row, rIdx) => (
                      <tr key={row.id ?? rIdx}>
                        <td style={idxTdStyle}>{rIdx + 1}</td>
                        <td style={tdStyle}>
                          <input
                            type="text"
                            value={row.ma_key}
                            onChange={(e) =>
                              handleCellChange(rIdx, 'ma_key', e.target.value)
                            }
                            onPaste={(e) => handlePaste(e, rIdx, 0)}
                            style={cellInputStyle}
                          />
                        </td>
                        <td style={tdStyle}>
                          <input
                            type="text"
                            value={row.name}
                            onChange={(e) =>
                              handleCellChange(rIdx, 'name', e.target.value)
                            }
                            onPaste={(e) => handlePaste(e, rIdx, 1)}
                            style={cellInputStyle}
                          />
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          ) : null}
        </View>
      )}

      {/* Check data: kiểm tra danh sách dán vào có key hay chưa có key */}
      {action === 'check' && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Check data vật tư (Kiểm tra có key / chưa có key)</Text>
          <Text style={styles.helper}>
            Copy cột mã hoặc tên vật tư từ Excel rồi dán vào ô dưới (Ctrl+V), bấm "Kiểm tra" để đối chiếu xem đã có Key hay chưa.
          </Text>

          {Platform.OS === 'web' ? (
            <textarea
              ref={bulkInputRef}
              placeholder="Dán dữ liệu từ Excel vào đây (Ctrl+V)..."
              spellCheck={false}
              style={{
                width: '100%',
                height: 110,
                resize: 'vertical',
                padding: '10px 12px',
                border: '1px solid #cbd5e1',
                borderRadius: 8,
                fontSize: 13,
                fontFamily: 'Consolas, Menlo, monospace',
                backgroundColor: '#f8fafc',
                color: '#0f172a',
                boxSizing: 'border-box',
              }}
            />
          ) : (
            <TextInput
              style={styles.bulkArea}
              multiline
              value={nativeBulkText}
              onChangeText={setNativeBulkText}
              placeholder="Dán dữ liệu từ Excel vào đây (Ctrl+V)..."
              placeholderTextColor="#94a3b8"
            />
          )}

          <View style={styles.checkBtnRow}>
            <TouchableOpacity
              style={[styles.primaryBtn, checkingBulk && styles.disabledBtn]}
              onPress={handleRunCheck}
              disabled={checkingBulk}
            >
              <Text style={styles.primaryBtnText}>
                {checkingBulk ? 'Đang kiểm tra...' : 'Kiểm tra'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.secondaryBtn}
              onPress={() => handleCopyCheckResults(false)}
            >
              <Text style={styles.secondaryBtnText}>Copy kết quả</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.warnCopyBtn}
              onPress={() => handleCopyCheckResults(true)}
            >
              <Text style={styles.warnCopyBtnText}>Copy mã chưa có key</Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.secondaryBtn} onPress={handleClearCheck}>
              <Text style={styles.secondaryBtnText}>Xóa</Text>
            </TouchableOpacity>
          </View>

          {checkResults.length > 0 && (
            <View style={styles.filterChipsRow}>
              <TouchableOpacity
                style={[styles.filterChip, checkFilter === 'all' && styles.filterChipActive]}
                onPress={() => {
                  setCheckFilter('all');
                  setCheckPage(0);
                }}
              >
                <Text style={styles.filterChipText}>
                  Tất cả: {checkResults.length.toLocaleString('vi-VN')}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.filterChip,
                  styles.chipOkBg,
                  checkFilter === 'ok' && styles.filterChipActive,
                ]}
                onPress={() => {
                  setCheckFilter('ok');
                  setCheckPage(0);
                }}
              >
                <Text style={[styles.filterChipText, { color: '#166534' }]}>
                  Có key / Khớp: {cntOk.toLocaleString('vi-VN')}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.filterChip,
                  styles.chipNearBg,
                  checkFilter === 'near' && styles.filterChipActive,
                ]}
                onPress={() => {
                  setCheckFilter('near');
                  setCheckPage(0);
                }}
              >
                <Text style={[styles.filterChipText, { color: '#92400e' }]}>
                  Chứa Key: {cntNear.toLocaleString('vi-VN')}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.filterChip,
                  styles.chipBadBg,
                  checkFilter === 'bad' && styles.filterChipActive,
                ]}
                onPress={() => {
                  setCheckFilter('bad');
                  setCheckPage(0);
                }}
              >
                <Text style={[styles.filterChipText, { color: '#991b1b' }]}>
                  Chưa có key: {cntBad.toLocaleString('vi-VN')}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {Platform.OS === 'web' && checkResults.length > 0 && (
            <View style={{ gap: 8 }}>
              <div style={{ width: '100%', overflowX: 'auto' }}>
                <table
                  style={{
                    borderCollapse: 'collapse',
                    width: '100%',
                    fontSize: 12,
                    backgroundColor: '#ffffff',
                  }}
                >
                  <thead>
                    <tr style={{ backgroundColor: '#1e293b', color: '#ffffff' }}>
                      <th style={thStyle}>STT</th>
                      <th style={thStyle}>Giá trị dán vào</th>
                      <th style={thStyle}>Key</th>
                      <th style={thStyle}>Tên vật tư (name)</th>
                      <th style={thStyle}>Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody>
                    {checkSlice.length === 0 ? (
                      <tr>
                        <td
                          colSpan={5}
                          style={{ padding: 18, textAlign: 'center', color: '#64748b' }}
                        >
                          Không có dòng nào thuộc nhóm này
                        </td>
                      </tr>
                    ) : (
                      checkSlice.map((r) => (
                        <tr
                          key={r.stt}
                          style={{
                            backgroundColor: r.type === 'bad' ? '#fef2f2' : '#ffffff',
                          }}
                        >
                          <td style={idxTdStyle}>{r.stt}</td>
                          <td style={previewTdStyle}>{r.raw}</td>
                          <td style={previewTdStyle}>
                            {r.item ? <b>{r.item.ma_key}</b> : '—'}
                          </td>
                          <td style={previewTdStyle}>
                            {r.item ? r.item.name : '—'}
                          </td>
                          <td style={previewTdStyle}>
                            <span
                              style={{
                                display: 'inline-block',
                                padding: '2px 8px',
                                borderRadius: 999,
                                fontWeight: 700,
                                fontSize: 11,
                                backgroundColor:
                                  r.type === 'ok'
                                    ? '#dcfce7'
                                    : r.type === 'near'
                                    ? '#fef3c7'
                                    : '#fee2e2',
                                color:
                                  r.type === 'ok'
                                    ? '#166534'
                                    : r.type === 'near'
                                    ? '#92400e'
                                    : '#991b1b',
                              }}
                            >
                              {r.label}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {filteredCheckList.length > PAGE_SIZE && (
                <View style={styles.pagerRow}>
                  <TouchableOpacity
                    style={[styles.secondaryBtn, safeCheckPage === 0 && styles.disabledBtn]}
                    disabled={safeCheckPage === 0}
                    onPress={() => setCheckPage((p) => Math.max(0, p - 1))}
                  >
                    <Text style={styles.secondaryBtnText}>← Trước</Text>
                  </TouchableOpacity>
                  <Text style={styles.helper}>
                    Trang {safeCheckPage + 1} / {totalCheckPages} (
                    {filteredCheckList.length.toLocaleString('vi-VN')} dòng)
                  </Text>
                  <TouchableOpacity
                    style={[
                      styles.secondaryBtn,
                      safeCheckPage >= totalCheckPages - 1 && styles.disabledBtn,
                    ]}
                    disabled={safeCheckPage >= totalCheckPages - 1}
                    onPress={() =>
                      setCheckPage((p) => Math.min(totalCheckPages - 1, p + 1))
                    }
                  >
                    <Text style={styles.secondaryBtnText}>Sau →</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          )}
        </View>
      )}
    </View>
  );
}

const thStyle: React.CSSProperties = {
  border: '1px solid #cbd5e1',
  padding: '6px 8px',
  textAlign: 'left',
  fontWeight: 600,
  whiteSpace: 'nowrap',
};

const idxTdStyle: React.CSSProperties = {
  border: '1px solid #cbd5e1',
  padding: '4px 8px',
  backgroundColor: '#f8fafc',
  color: '#475569',
  textAlign: 'center',
  width: 52,
};

const tdStyle: React.CSSProperties = {
  border: '1px solid #cbd5e1',
  padding: 0,
};

const previewTdStyle: React.CSSProperties = {
  border: '1px solid #cbd5e1',
  padding: '5px 8px',
  color: '#0f172a',
  whiteSpace: 'nowrap',
};

const cellInputStyle: React.CSSProperties = {
  width: '100%',
  minWidth: 160,
  border: 'none',
  outline: 'none',
  padding: '6px 8px',
  fontSize: 12,
  boxSizing: 'border-box',
  backgroundColor: 'transparent',
  color: '#0f172a',
};

const styles = StyleSheet.create({
  panel: { gap: 12 },
  subBtnRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  subBtn: {
    paddingVertical: 9,
    paddingHorizontal: 14,
    borderRadius: 8,
    backgroundColor: '#e2e8f0',
  },
  subBtnActive: { backgroundColor: '#0f172a' },
  subBtnText: { fontSize: 13, fontWeight: '600', color: '#0f172a' },
  subBtnTextActive: { color: '#ffffff' },
  exportBtn: {
    paddingVertical: 9,
    paddingHorizontal: 14,
    borderRadius: 8,
    backgroundColor: '#059669',
  },
  exportBtnText: { fontSize: 13, fontWeight: '600', color: '#ffffff' },
  deleteBtn: {
    paddingVertical: 9,
    paddingHorizontal: 14,
    borderRadius: 8,
    backgroundColor: '#dc2626',
  },
  deleteBtnText: { fontSize: 13, fontWeight: '600', color: '#ffffff' },
  statusBanner: {
    backgroundColor: '#eff6ff',
    borderWidth: 1,
    borderColor: '#bfdbfe',
    padding: 10,
    borderRadius: 8,
  },
  statusText: { color: '#1e40af', fontSize: 13, fontWeight: '500' },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 10,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    gap: 12,
  },
  cardTitle: { fontSize: 17, fontWeight: '700', color: '#0f172a' },
  helper: { fontSize: 13, color: '#64748b' },
  modeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  modeBtn: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    backgroundColor: '#f8fafc',
  },
  modeBtnActive: { backgroundColor: '#2563eb', borderColor: '#2563eb' },
  modeBtnText: { fontSize: 13, fontWeight: '600', color: '#334155' },
  modeBtnTextActive: { color: '#ffffff' },
  pickerRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  fileName: { fontSize: 13, fontWeight: '600', color: '#0f172a' },
  chipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    backgroundColor: '#f1f5f9',
  },
  chipActive: { backgroundColor: '#0f172a', borderColor: '#0f172a' },
  chipText: { fontSize: 12, fontWeight: '600', color: '#334155' },
  chipTextActive: { color: '#ffffff' },
  actionBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  countText: { fontSize: 13, fontWeight: '600', color: '#1e293b' },
  primaryBtn: {
    backgroundColor: '#2563eb',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 8,
  },
  primaryBtnText: { color: '#ffffff', fontWeight: '600', fontSize: 14 },
  disabledBtn: { opacity: 0.55 },
  formGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  fieldBox: { width: 220, gap: 4 },
  fieldLabel: { fontSize: 12, fontWeight: '600', color: '#334155' },
  fieldInput: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
    fontSize: 13,
    backgroundColor: '#ffffff',
  },
  searchBar: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  searchInput: {
    flex: 1,
    minWidth: 220,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 14,
    backgroundColor: '#ffffff',
  },
  searchBtn: {
    backgroundColor: '#334155',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 8,
  },
  searchBtnText: { color: '#ffffff', fontWeight: '600', fontSize: 13 },
  saveBtn: {
    backgroundColor: '#2563eb',
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 8,
  },
  saveBtnText: { color: '#ffffff', fontWeight: '600', fontSize: 13 },

  bulkArea: {
    minHeight: 110,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    padding: 10,
    fontSize: 13,
    color: '#0f172a',
    backgroundColor: '#f8fafc',
    textAlignVertical: 'top',
  },
  checkBtnRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  secondaryBtn: {
    backgroundColor: '#e2e8f0',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 8,
  },
  secondaryBtnText: { color: '#1e293b', fontWeight: '600', fontSize: 13 },
  warnCopyBtn: {
    backgroundColor: '#fef3c7',
    borderWidth: 1,
    borderColor: '#fcd34d',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 8,
  },
  warnCopyBtnText: { color: '#92400e', fontWeight: '700', fontSize: 13 },
  filterChipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  filterChip: {
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: 999,
    backgroundColor: '#e2e8f0',
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  filterChipActive: { borderColor: '#0f172a' },
  filterChipText: { fontSize: 12, fontWeight: '700', color: '#1e293b' },
  chipOkBg: { backgroundColor: '#dcfce7' },
  chipNearBg: { backgroundColor: '#fef3c7' },
  chipBadBg: { backgroundColor: '#fee2e2' },
  pagerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginTop: 4,
  },
});
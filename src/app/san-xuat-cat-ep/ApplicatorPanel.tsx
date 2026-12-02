import React, { useState } from 'react';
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

type ApplicatorRow = {
  id?: number;
  no: string;
  name: string;
};

type ActionTab = 'export' | 'add' | 'update' | 'delete';
type AddMode = 'auto' | 'manual';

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

export default function ApplicatorPanel() {
  const [action, setAction] = useState<ActionTab>('update');
  const [addMode, setAddMode] = useState<AddMode>('auto');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Thêm thủ công (2 ô: no, name)
  const [newNo, setNewNo] = useState('');
  const [newName, setNewName] = useState('');
  const [savingAdd, setSavingAdd] = useState(false);

  // Thêm tự động từ Excel theo sheet
  const [workbook, setWorkbook] = useState<XLSX.WorkBook | null>(null);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [selectedSheet, setSelectedSheet] = useState('');
  const [excelFileName, setExcelFileName] = useState('');
  const [parsedItems, setParsedItems] = useState<ApplicatorRow[]>([]);
  const [uploadingExcel, setUploadingExcel] = useState(false);

  // Cập nhật theo no / name
  const [searchQuery, setSearchQuery] = useState('');
  const [editRows, setEditRows] = useState<ApplicatorRow[]>([]);
  const [loadingRows, setLoadingRows] = useState(false);
  const [savingUpdate, setSavingUpdate] = useState(false);

  // Xóa toàn bộ
  const [deletingAll, setDeletingAll] = useState(false);

  const notify = (title: string, message: string) => {
    if (Platform.OS === 'web') {
      alert(`${title}: ${message}`);
    } else {
      Alert.alert(title, message);
    }
  };

  const fetchApplicators = async (qText = '') => {
    const trimmed = qText.trim();
    if (!trimmed) {
      setEditRows([]);
      setStatusMsg('Nhập no hoặc name rồi bấm "Tìm kiếm".');
      return;
    }

    setLoadingRows(true);
    setStatusMsg(null);
    try {
      const res = await fetch(
        `/api/san-xuat-cat-ep/applicator?q=${encodeURIComponent(trimmed)}`
      );
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg(data.error || 'Lỗi tải dữ liệu applicator');
        return;
      }
      const rows: ApplicatorRow[] = (data.rows || []).map((r: any) => ({
        id: r.id,
        no: String(r.no ?? ''),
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

  // 1. Xuất CSV
  const handleExport = async () => {
    setStatusMsg(null);
    try {
      const res = await fetch('/api/san-xuat-cat-ep/applicator');
      const data = await res.json();
      if (!res.ok) {
        notify('Lỗi', data.error || 'Không xuất được dữ liệu applicator');
        return;
      }
      const rows: any[] = data.rows || [];
      const header = 'no,name';
      const lines = rows.map(
        (r) => `${escapeCsvCell(r.no)},${escapeCsvCell(r.name)}`
      );
      const csv = '\uFEFF' + [header, ...lines].join('\r\n');

      if (Platform.OS === 'web') {
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.setAttribute('download', 'applicator.csv');
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        setStatusMsg(`Đã xuất ${rows.length} dòng ra file applicator.csv`);
      }
    } catch {
      notify('Lỗi', 'Không thể xuất file applicator');
    }
  };

  // 2a. Thêm thủ công 1 applicator
  const handleAddManual = async () => {
    if (!newNo.trim() && !newName.trim()) {
      notify('Thông báo', 'Nhập ít nhất no hoặc name');
      return;
    }

    setSavingAdd(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/san-xuat-cat-ep/applicator', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          item: {
            no: cleanVal(newNo),
            name: cleanVal(newName),
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify('Lỗi', data.error || 'Không thêm được applicator');
        return;
      }
      setNewNo('');
      setNewName('');
      setStatusMsg('Đã thêm 1 applicator thành công');
      notify('Thành công', 'Đã thêm dữ liệu applicator');
    } catch {
      notify('Lỗi', 'Lỗi kết nối khi thêm applicator');
    } finally {
      setSavingAdd(false);
    }
  };

  // 2b. Thêm tự động từ Excel theo sheet
  const extractSheetRows = (wb: XLSX.WorkBook, sheetName: string): ApplicatorRow[] => {
    const ws = wb.Sheets[sheetName];
    if (!ws) return [];

    const rawObjects = XLSX.utils.sheet_to_json<Record<string, any>>(ws, {
      defval: '',
      raw: false,
    });

    const mapped: ApplicatorRow[] = [];
    for (const raw of rawObjects) {
      const lookup: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw)) {
        lookup[String(k || '').trim().toLowerCase()] = cleanVal(v);
      }

      const noVal = lookup['no'] ?? lookup['stt'] ?? '';
      const nameVal = lookup['name'] ?? lookup['ten'] ?? '';
      if (noVal !== '' || nameVal !== '') {
        mapped.push({ no: noVal, name: nameVal });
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
      const res = await fetch('/api/san-xuat-cat-ep/applicator', {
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
      notify('Thành công', `Đã thêm ${data.count ?? parsedItems.length} dòng applicator`);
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
    field: 'no' | 'name',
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
    const cols: ('no' | 'name')[] = ['no', 'name'];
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
      const res = await fetch('/api/san-xuat-cat-ep/applicator', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows: editRows }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify('Lỗi', data.error || 'Không lưu được cập nhật');
        return;
      }
      setStatusMsg(`Đã cập nhật ${data.updated ?? editRows.length} dòng applicator`);
      notify('Thành công', 'Đã lưu cập nhật dữ liệu applicator');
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
        ? window.confirm('Bạn có chắc chắn muốn XÓA TẤT CẢ dữ liệu applicator không?')
        : true;
    if (!ok) return;

    setDeletingAll(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/san-xuat-cat-ep/applicator?all=true', {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) {
        notify('Lỗi', data.error || 'Không xóa được dữ liệu');
        return;
      }
      setEditRows([]);
      setStatusMsg('Đã xóa toàn bộ dữ liệu applicator');
      notify('Đã xóa', 'Toàn bộ dữ liệu applicator đã được xóa');
    } catch {
      notify('Lỗi kết nối', 'Không thể xóa dữ liệu');
    } finally {
      setDeletingAll(false);
    }
  };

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
          <Text style={styles.exportBtnText}>Xuất file applicator</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.subBtn, action === 'add' && styles.subBtnActive]}
          onPress={() => {
            setAction('add');
            setStatusMsg(null);
          }}
        >
          <Text style={[styles.subBtnText, action === 'add' && styles.subBtnTextActive]}>
            Thêm data applicator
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
            Cập nhật applicator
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
            {deletingAll ? 'Đang xóa...' : 'Xóa applicator'}
          </Text>
        </TouchableOpacity>
      </View>

      {statusMsg && (
        <View style={styles.statusBanner}>
          <Text style={styles.statusText}>{statusMsg}</Text>
        </View>
      )}

      {/* Thêm data applicator: 2 chế độ Tự động (Excel + sheet) & Thủ công (2 ô: no, name) */}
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
                Chọn file Excel (.xlsx, .xls, .csv) có cột no và name, chọn sheet cần tải lên.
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
                        <th style={thStyle}>no</th>
                        <th style={thStyle}>name</th>
                      </tr>
                    </thead>
                    <tbody>
                      {parsedItems.slice(0, 20).map((row, idx) => (
                        <tr key={idx}>
                          <td style={idxTdStyle}>{idx + 1}</td>
                          <td style={previewTdStyle}>{row.no}</td>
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
              <Text style={styles.cardTitle}>Thêm thủ công (no & name)</Text>
              <View style={styles.formGrid}>
                <View style={styles.fieldBox}>
                  <Text style={styles.fieldLabel}>1. no</Text>
                  <TextInput
                    style={styles.fieldInput}
                    value={newNo}
                    onChangeText={setNewNo}
                    placeholder="no"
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
                  {savingAdd ? 'Đang lưu...' : '+ Thêm applicator'}
                </Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      )}

      {/* Cập nhật applicator: tìm theo no / name + lưới kiểu Excel hỗ trợ paste */}
      {action === 'update' && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Cập nhật dữ liệu applicator (Tìm theo no / name)</Text>
          <Text style={styles.helper}>
            Nhập no hoặc name để tìm các dòng tương đồng. Có thể sửa trực tiếp hoặc copy từ Excel và dán (Ctrl+V) vào ô bắt đầu.
          </Text>

          <View style={styles.searchBar}>
            <TextInput
              style={styles.searchInput}
              placeholder="Nhập no hoặc name..."
              value={searchQuery}
              onChangeText={setSearchQuery}
              onSubmitEditing={() => fetchApplicators(searchQuery)}
            />
            <TouchableOpacity
              style={styles.searchBtn}
              onPress={() => fetchApplicators(searchQuery)}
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
                    <th style={thStyle}>no</th>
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
                            value={row.no}
                            onChange={(e) =>
                              handleCellChange(rIdx, 'no', e.target.value)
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
  width: 48,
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
});
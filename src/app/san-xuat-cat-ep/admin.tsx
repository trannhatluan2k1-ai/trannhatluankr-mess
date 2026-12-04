import { getUserRole } from '@/lib/auth';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as XLSX from 'xlsx';
import ApplicatorPanel from './ApplicatorPanel';
import AccountPanel from './AccountPanel';
import MaterialPanel from './MaterialPanel';
import PermissionPanel from './PermissionPanel';
import StandardPanel from './StandardPanel';

const FIELDS = [
  'masp',
  'maday',
  'tensanpham',
  'daydien',
  'mauday',
  'tuota',
  'tuotb',
  'chieudai',
  'gctera',
  'gcseala',
  'gcterb',
  'gcsealb',
  'tera',
  'seala',
  'terb',
  'sealb',
  'tg',
  'gc',
] as const;

type SublistField = (typeof FIELDS)[number];

type SublistRow = {
  id?: number;
} & Record<SublistField, string>;

type MainSection =
  | 'sublist'
  | 'tieu-chuan-ep'
  | 'vat-tu'
  | 'applicator'
  | 'permissions'
  | 'accounts';
type SublistAction = 'export' | 'add' | 'update' | 'delete';
type AddMode = 'auto' | 'manual';

function emptyRow(): SublistRow {
  return {
    masp: '',
    maday: '',
    tensanpham: '',
    daydien: '',
    mauday: '',
    tuota: '',
    tuotb: '',
    chieudai: '',
    gctera: '',
    gcseala: '',
    gcterb: '',
    gcsealb: '',
    tera: '',
    seala: '',
    terb: '',
    sealb: '',
    tg: '',
    gc: '',
  };
}

function escapeCsvCell(val: any): string {
  const s = String(val ?? '');
  if (s.includes('"') || s.includes(',') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function normalizeHeader(h: string): string {
  return String(h || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');
}

export default function AdminScreen() {
  const [checking, setChecking] = useState(true);
  const [allowed, setAllowed] = useState(false);

  const [activeSection, setActiveSection] = useState<MainSection>('sublist');
  const [sublistAction, setSublistAction] = useState<SublistAction>('update');
  const [addMode, setAddMode] = useState<AddMode>('auto');

  // State Thêm thủ công (18 ô)
  const [newItem, setNewItem] = useState<SublistRow>(emptyRow());
  const [savingAdd, setSavingAdd] = useState(false);

  // State Thêm tự động từ file Excel theo sheet
  const [workbook, setWorkbook] = useState<XLSX.WorkBook | null>(null);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [selectedSheet, setSelectedSheet] = useState<string>('');
  const [excelFileName, setExcelFileName] = useState<string>('');
  const [parsedItems, setParsedItems] = useState<SublistRow[]>([]);
  const [uploadingExcel, setUploadingExcel] = useState(false);

  // State Cập nhật Sublist (tìm theo maday + lưới dạng Excel)
  const [searchMaday, setSearchMaday] = useState('');
  const [editRows, setEditRows] = useState<SublistRow[]>([]);
  const [loadingRows, setLoadingRows] = useState(false);
  const [savingUpdate, setSavingUpdate] = useState(false);

  // State Xóa Sublist
  const [deletingAll, setDeletingAll] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    getUserRole().then((role) => {
      setAllowed((role || '').trim().toLowerCase() === 'admin');
      setChecking(false);
    });
  }, []);

  const notify = (title: string, message: string) => {
    if (Platform.OS === 'web') {
      alert(`${title}: ${message}`);
    } else {
      Alert.alert(title, message);
    }
  };

const fetchSublistByMaday = async (queryMaday = '') => {
    const trimmed = queryMaday.trim();
    if (!trimmed) {
      setEditRows([]);
      setStatusMsg('Nhập mã dây (maday) rồi bấm "Tìm mã dây" để tránh tải toàn bộ dữ liệu lớn.');
      return;
    }

    setLoadingRows(true);
    setStatusMsg(null);
    try {
      const q = encodeURIComponent(trimmed);
      const res = await fetch(`/api/san-xuat-cat-ep/sublist?maday=${q}`);
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg(data.error || 'Lỗi tải dữ liệu Sublist');
        return;
      }
      const normalized: SublistRow[] = (data.rows || []).map((r: any) => {
        const item: SublistRow = { id: r.id, ...emptyRow() };
        for (const f of FIELDS) {
          item[f] = String(r[f] ?? '');
        }
        return item;
      });
      setEditRows(normalized);
      setStatusMsg(`Tìm thấy ${normalized.length} dòng khớp mã dây "${trimmed}"`);
    } catch {
      setStatusMsg('Lỗi kết nối tới máy chủ');
    } finally {
      setLoadingRows(false);
    }
  };


  // 1. Xuất file CSV (mở bằng Excel)
  const handleExportSublist = async () => {
    setStatusMsg(null);
    try {
      const res = await fetch('/api/san-xuat-cat-ep/sublist');
      const data = await res.json();
      if (!res.ok) {
        notify('Lỗi', data.error || 'Không xuất được dữ liệu Sublist');
        return;
      }
      const rows: any[] = data.rows || [];
      const headerLine = FIELDS.join(',');
      const bodyLines = rows.map((r) => FIELDS.map((f) => escapeCsvCell(r[f])).join(','));
      const csvContent = '\uFEFF' + [headerLine, ...bodyLines].join('\r\n');

      if (Platform.OS === 'web') {
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.setAttribute('download', 'sublist.csv');
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
        setStatusMsg(`Đã xuất ${rows.length} dòng ra file sublist.csv`);
      }
    } catch {
      notify('Lỗi', 'Không thể xuất file Sublist');
    }
  };

  // 2a. Thêm thủ công 1 item vào Sublist
  const handleAddItem = async () => {
    setSavingAdd(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/san-xuat-cat-ep/sublist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item: newItem }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify('Lỗi', data.error || 'Không thêm được item');
        return;
      }
      setNewItem(emptyRow());
      setStatusMsg('Đã thêm 1 item vào Sublist thành công');
      notify('Thành công', 'Đã thêm dữ liệu vào Sublist');
    } catch {
      notify('Lỗi', 'Lỗi kết nối khi thêm dữ liệu');
    } finally {
      setSavingAdd(false);
    }
  };

  // 2b. Đọc file Excel, chọn sheet & tải hàng loạt lên Sublist
  const extractSheetRows = (wb: XLSX.WorkBook, sheetName: string): SublistRow[] => {
    const ws = wb.Sheets[sheetName];
    if (!ws) return [];

    const rawObjects = XLSX.utils.sheet_to_json<Record<string, any>>(ws, {
      defval: '',
    });

    const mapped: SublistRow[] = [];
    for (const raw of rawObjects) {
      const normalizedMap: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw)) {
        normalizedMap[normalizeHeader(k)] = String(v ?? '').trim();
      }

      const row = emptyRow();
      let hasAnyValue = false;
      for (const field of FIELDS) {
        const val = normalizedMap[field] ?? '';
        row[field] = val;
        if (val !== '') hasAnyValue = true;
      }
      if (hasAnyValue) {
        mapped.push(row);
      }
    }
    return mapped;
  };

  const handleExcelFileChange = async (e: any) => {
    const file: File | undefined = e.target?.files?.[0];
    if (!file) return;

    setStatusMsg(null);
    setExcelFileName(file.name);

    try {
      const buffer = await file.arrayBuffer();
      const wb = XLSX.read(buffer, { type: 'array' });
      const names = wb.SheetNames || [];

      setWorkbook(wb);
      setSheetNames(names);

      const firstSheet = names[0] || '';
      setSelectedSheet(firstSheet);

      if (firstSheet) {
        const rows = extractSheetRows(wb, firstSheet);
        setParsedItems(rows);
        setStatusMsg(
          `Đã đọc file "${file.name}" — Sheet "${firstSheet}": ${rows.length} dòng hợp lệ`
        );
      } else {
        setParsedItems([]);
        setStatusMsg('File không có sheet nào');
      }
    } catch {
      notify('Lỗi đọc file', 'Không thể đọc file Excel này.');
    }
  };

  const handleSelectSheet = (sheetName: string) => {
    setSelectedSheet(sheetName);
    if (!workbook) return;
    const rows = extractSheetRows(workbook, sheetName);
    setParsedItems(rows);
    setStatusMsg(`Sheet "${sheetName}": ${rows.length} dòng hợp lệ`);
  };

  const handleUploadExcelItems = async () => {
    if (parsedItems.length === 0) {
      notify('Thông báo', 'Không có dữ liệu hợp lệ trong sheet đã chọn để tải lên');
      return;
    }

    setUploadingExcel(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/san-xuat-cat-ep/sublist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: parsedItems }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify('Lỗi', data.error || 'Không tải dữ liệu Excel lên được');
        return;
      }

      setStatusMsg(
        `Đã tải lên thành công ${data.count ?? parsedItems.length} dòng từ sheet "${selectedSheet}" vào Sublist`
      );
      notify('Thành công', `Đã thêm ${data.count ?? parsedItems.length} dòng vào Sublist`);
      setParsedItems([]);
    } catch {
      notify('Lỗi kết nối', 'Không thể gửi dữ liệu lên máy chủ');
    } finally {
      setUploadingExcel(false);
    }
  };

  // 3. Sửa từng ô hoặc dán (paste) trực tiếp từ Excel trên Web
  const handleCellChange = (rowIdx: number, field: SublistField, value: string) => {
    setEditRows((prev) =>
      prev.map((r, i) => (i === rowIdx ? { ...r, [field]: value } : r))
    );
  };

  const handleExcelPaste = (
    e: any,
    startRowIdx: number,
    startColIdx: number
  ) => {
    const text: string = e.clipboardData?.getData('text/plain') || '';
    if (!text) return;

    const lines = text
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .split('\n')
      .filter((line) => line.length > 0);

    if (lines.length === 1 && !lines[0].includes('\t')) {
      return;
    }

    e.preventDefault();
    setEditRows((prev) => {
      const next = prev.map((r) => ({ ...r }));
      lines.forEach((line, rOffset) => {
        const targetRow = startRowIdx + rOffset;
        if (targetRow >= next.length) return;
        const cells = line.split('\t');
        cells.forEach((cellVal, cOffset) => {
          const targetCol = startColIdx + cOffset;
          if (targetCol < FIELDS.length) {
            const fieldName = FIELDS[targetCol];
            next[targetRow][fieldName] = cellVal.trim();
          }
        });
      });
      return next;
    });
    setStatusMsg('Đã dán dữ liệu từ Excel vào bảng — bấm "Lưu cập nhật" để ghi vào DB');
  };

  const handleSaveUpdate = async () => {
    setSavingUpdate(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/san-xuat-cat-ep/sublist', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows: editRows }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify('Lỗi', data.error || 'Không lưu được cập nhật');
        return;
      }
      setStatusMsg(`Đã cập nhật ${data.updated ?? editRows.length} dòng Sublist`);
      notify('Thành công', 'Đã lưu cập nhật Sublist');
    } catch {
      notify('Lỗi', 'Lỗi kết nối khi lưu cập nhật');
    } finally {
      setSavingUpdate(false);
    }
  };

  // 4. Xóa toàn bộ Sublist
  const handleDeleteAllSublist = async () => {
    const confirmed =
      Platform.OS === 'web'
        ? window.confirm('Bạn có chắc chắn muốn XÓA TẤT CẢ item trong Sublist không?')
        : true;

    if (!confirmed) return;

    setDeletingAll(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/san-xuat-cat-ep/sublist?all=true', {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) {
        notify('Lỗi', data.error || 'Không xóa được Sublist');
        return;
      }
      setEditRows([]);
      setStatusMsg('Đã xóa toàn bộ item trong Sublist');
      notify('Đã xóa', 'Toàn bộ item trong Sublist đã được xóa');
    } catch {
      notify('Lỗi', 'Lỗi kết nối khi xóa Sublist');
    } finally {
      setDeletingAll(false);
    }
  };

  if (checking) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#2563eb" />
      </View>
    );
  }

  if (!allowed) {
    return (
      <View style={styles.center}>
        <Text style={styles.deniedTitle}>Không có quyền truy cập</Text>
        <Text style={styles.deniedSub}>Khu vực này chỉ dành cho tài khoản có vai trò Admin.</Text>
      </View>
    );
  }

  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.pageContent}>
      <Text style={styles.heading}>Quản trị Admin — Sản Xuất - Cắt ép</Text>

      {/* 4 Nút chính trên Admin */}
      <View style={styles.mainBtnRow}>
        <TouchableOpacity
          style={[styles.mainBtn, activeSection === 'accounts' && styles.mainBtnActive]}
          onPress={() => setActiveSection('accounts')}
        >
          <Text style={[styles.mainBtnText, activeSection === 'accounts' && styles.mainBtnTextActive]}>
            Quản lý tài khoản
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.mainBtn, activeSection === 'permissions' && styles.mainBtnActive]}
          onPress={() => setActiveSection('permissions')}
        >
          <Text style={[styles.mainBtnText, activeSection === 'permissions' && styles.mainBtnTextActive]}>
            Phân quyền lệnh sản xuất
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.mainBtn, activeSection === 'sublist' && styles.mainBtnActive]}
          onPress={() => setActiveSection('sublist')}
        >
          <Text style={[styles.mainBtnText, activeSection === 'sublist' && styles.mainBtnTextActive]}>
            Cập nhật Sublist
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.mainBtn, activeSection === 'tieu-chuan-ep' && styles.mainBtnActive]}
          onPress={() => setActiveSection('tieu-chuan-ep')}
        >
          <Text
            style={[styles.mainBtnText, activeSection === 'tieu-chuan-ep' && styles.mainBtnTextActive]}
          >
            Cập nhật tiêu chuẩn ép
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.mainBtn, activeSection === 'vat-tu' && styles.mainBtnActive]}
          onPress={() => setActiveSection('vat-tu')}
        >
          <Text style={[styles.mainBtnText, activeSection === 'vat-tu' && styles.mainBtnTextActive]}>
            Cập nhật dữ liệu vật tư
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.mainBtn, activeSection === 'applicator' && styles.mainBtnActive]}
          onPress={() => setActiveSection('applicator')}
        >
          <Text
            style={[styles.mainBtnText, activeSection === 'applicator' && styles.mainBtnTextActive]}
          >
            Cập nhật Applicator
          </Text>
        </TouchableOpacity>
      </View>

      {/* Panel Sublist */}
      {activeSection === 'sublist' && (
        <View style={styles.panel}>
          <View style={styles.subBtnRow}>
            <TouchableOpacity
              style={styles.exportBtn}
              onPress={() => {
                setSublistAction('export');
                handleExportSublist();
              }}
            >
              <Text style={styles.exportBtnText}>Xuất file sublist</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.subBtn, sublistAction === 'add' && styles.subBtnActive]}
              onPress={() => {
                setSublistAction('add');
                setStatusMsg(null);
              }}
            >
              <Text style={[styles.subBtnText, sublistAction === 'add' && styles.subBtnTextActive]}>
                Thêm data vào sublist
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.subBtn, sublistAction === 'update' && styles.subBtnActive]}
              onPress={() => {
                setSublistAction('update');
                fetchSublistByMaday(searchMaday);
              }}
            >
              <Text style={[styles.subBtnText, sublistAction === 'update' && styles.subBtnTextActive]}>
                Cập nhật Sublist
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.deleteBtn}
              onPress={() => {
                setSublistAction('delete');
                handleDeleteAllSublist();
              }}
              disabled={deletingAll}
            >
              <Text style={styles.deleteBtnText}>
                {deletingAll ? 'Đang xóa...' : 'Xóa Sublist'}
              </Text>
            </TouchableOpacity>
          </View>

          {statusMsg && (
            <View style={styles.statusBanner}>
              <Text style={styles.statusText}>{statusMsg}</Text>
            </View>
          )}

          {/* Chức năng: Thêm data vào sublist (2 dạng: Thêm tự động từ Excel & Thêm thủ công 18 ô) */}
          {sublistAction === 'add' && (
            <View style={styles.card}>
              <View style={styles.addModeRow}>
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
                  <Text style={styles.cardTitle}>Thêm tự động (Từ file Excel theo sheet)</Text>
                  <Text style={styles.helperNote}>
                    Chọn file Excel (.xlsx, .xls, .csv), chọn sheet cần tải, hệ thống sẽ tự khớp các cột tương ứng vào Sublist.
                  </Text>

                  {Platform.OS === 'web' ? (
                    <View style={styles.excelPickerRow}>
                      <input
                        type="file"
                        accept=".xlsx,.xls,.csv"
                        onChange={handleExcelFileChange}
                        style={{ fontSize: 13 }}
                      />
                      {excelFileName ? (
                        <Text style={styles.fileChosenText}>File: {excelFileName}</Text>
                      ) : null}
                    </View>
                  ) : (
                    <Text style={styles.helperNote}>
                      Chức năng chọn file Excel hiện hỗ trợ trên giao diện Web.
                    </Text>
                  )}

                  {sheetNames.length > 0 && (
                    <View style={{ gap: 6 }}>
                      <Text style={styles.fieldLabel}>Chọn sheet:</Text>
                      <View style={styles.sheetChipsRow}>
                        {sheetNames.map((name) => {
                          const active = name === selectedSheet;
                          return (
                            <TouchableOpacity
                              key={name}
                              style={[styles.sheetChip, active && styles.sheetChipActive]}
                              onPress={() => handleSelectSheet(name)}
                            >
                              <Text
                                style={[
                                  styles.sheetChipText,
                                  active && styles.sheetChipTextActive,
                                ]}
                              >
                                {name}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    </View>
                  )}

                  <View style={styles.excelActionBar}>
                    <Text style={styles.previewCountText}>
                      Số dòng sẵn sàng tải lên: {parsedItems.length}
                    </Text>

                    <TouchableOpacity
                      style={[
                        styles.primaryBtn,
                        (uploadingExcel || parsedItems.length === 0) && styles.btnDisabled,
                      ]}
                      onPress={handleUploadExcelItems}
                      disabled={uploadingExcel || parsedItems.length === 0}
                    >
                      <Text style={styles.primaryBtnText}>
                        {uploadingExcel ? 'Đang tải lên...' : 'Tải dữ liệu lên Sublist'}
                      </Text>
                    </TouchableOpacity>
                  </View>

                  {Platform.OS === 'web' && parsedItems.length > 0 && (
                    <div style={{ width: '100%', overflowX: 'auto', marginTop: 6 }}>
                      <table
                        style={{
                          borderCollapse: 'collapse',
                          width: '100%',
                          minWidth: 1600,
                          fontSize: 12,
                          backgroundColor: '#ffffff',
                        }}
                      >
                        <thead>
                          <tr style={{ backgroundColor: '#334155', color: '#ffffff' }}>
                            <th style={thStyle}>#</th>
                            {FIELDS.map((f) => (
                              <th key={f} style={thStyle}>
                                {f}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {parsedItems.slice(0, 20).map((row, idx) => (
                            <tr key={idx}>
                              <td style={idxTdStyle}>{idx + 1}</td>
                              {FIELDS.map((field) => (
                                <td key={field} style={previewTdStyle}>
                                  {row[field]}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {parsedItems.length > 20 && (
                        <div style={{ fontSize: 12, color: '#64748b', marginTop: 6 }}>
                          Đang xem trước 20/{parsedItems.length} dòng đầu tiên. Khi bấm tải lên sẽ lưu đủ {parsedItems.length} dòng.
                        </div>
                      )}
                    </div>
                  )}
                </View>
              )}

              {addMode === 'manual' && (
                <View style={{ gap: 12 }}>
                  <Text style={styles.cardTitle}>Thêm thủ công (18 ô nhập)</Text>
                  <View style={styles.formGrid}>
                    {FIELDS.map((field, index) => (
                      <View key={field} style={styles.fieldBox}>
                        <Text style={styles.fieldLabel}>
                          {index + 1}. {field}
                        </Text>
                        <TextInput
                          style={styles.fieldInput}
                          value={newItem[field]}
                          onChangeText={(val) =>
                            setNewItem((prev) => ({ ...prev, [field]: val }))
                          }
                          placeholder={field}
                        />
                      </View>
                    ))}
                  </View>

                  <TouchableOpacity
                    style={[styles.primaryBtn, savingAdd && styles.btnDisabled]}
                    onPress={handleAddItem}
                    disabled={savingAdd}
                  >
                    <Text style={styles.primaryBtnText}>
                      {savingAdd ? 'Đang lưu...' : '+ Thêm vào Sublist'}
                    </Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          )}

          {/* Chức năng: Cập nhật Sublist (tìm theo maday + lưới kiểu Excel hỗ trợ paste) */}
          {sublistAction === 'update' && (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Cập nhật Sublist (Tìm theo mã dây)</Text>
              <Text style={styles.helperNote}>
                Nhập mã dây (ví dụ: 00148739) để lọc các mã tương đồng. Có thể sửa trực tiếp từng ô hoặc copy vùng ô từ Excel và dán (Ctrl+V) vào ô bắt đầu.
              </Text>

              <View style={styles.searchBar}>
                <TextInput
                  style={styles.searchInput}
                  placeholder="Nhập mã dây (maday)..."
                  value={searchMaday}
                  onChangeText={setSearchMaday}
                  onSubmitEditing={() => fetchSublistByMaday(searchMaday)}
                />
                <TouchableOpacity
                  style={styles.searchBtn}
                  onPress={() => fetchSublistByMaday(searchMaday)}
                >
                  <Text style={styles.searchBtnText}>Tìm mã dây</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.saveUpdateBtn}
                  onPress={handleSaveUpdate}
                  disabled={savingUpdate || editRows.length === 0}
                >
                  <Text style={styles.saveUpdateBtnText}>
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
                      minWidth: 1600,
                      fontSize: 12,
                      backgroundColor: '#ffffff',
                    }}
                  >
                    <thead>
                      <tr style={{ backgroundColor: '#1e293b', color: '#ffffff' }}>
                        <th style={thStyle}>#</th>
                        {FIELDS.map((f) => (
                          <th key={f} style={thStyle}>
                            {f}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {editRows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={FIELDS.length + 1}
                            style={{ padding: 20, textAlign: 'center', color: '#64748b' }}
                          >
                            Chưa có dữ liệu khớp mã dây
                          </td>
                        </tr>
                      ) : (
                        editRows.map((row, rIdx) => (
                          <tr key={row.id ?? rIdx}>
                            <td style={idxTdStyle}>{rIdx + 1}</td>
                            {FIELDS.map((field, cIdx) => (
                              <td key={field} style={tdStyle}>
                                <input
                                  type="text"
                                  value={row[field] ?? ''}
                                  onChange={(e) =>
                                    handleCellChange(rIdx, field, e.target.value)
                                  }
                                  onPaste={(e) => handleExcelPaste(e, rIdx, cIdx)}
                                  style={cellInputStyle}
                                />
                              </td>
                            ))}
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Text style={styles.helperNote}>
                  Chỉnh sửa lưới dạng Excel tối ưu trên giao diện Web.
                </Text>
              )}
            </View>
          )}
        </View>
      )}

      {/* 3 Nút còn lại: giữ chỗ để phát triển tiếp từng phần */}
      {activeSection === 'tieu-chuan-ep' && <StandardPanel />}
      {activeSection === 'vat-tu' && <MaterialPanel />}
      {activeSection === 'applicator' && <ApplicatorPanel />}
      {activeSection === 'permissions' && (
        <View style={styles.panel}>
          <PermissionPanel />
        </View>
      )}
      {activeSection === 'accounts' && (
        <View style={styles.panel}>
          <AccountPanel />
        </View>
      )}
    </ScrollView>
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
  minWidth: 95,
  border: 'none',
  outline: 'none',
  padding: '6px 8px',
  fontSize: 12,
  boxSizing: 'border-box',
  backgroundColor: 'transparent',
  color: '#0f172a',
};

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#f8fafc' },
  pageContent: { padding: 24, gap: 16 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  heading: { fontSize: 22, fontWeight: '700', color: '#0f172a' },
  deniedTitle: { fontSize: 20, fontWeight: '700', color: '#dc2626', marginBottom: 6 },
  deniedSub: { fontSize: 14, color: '#64748b' },

  mainBtnRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  mainBtn: {
    paddingVertical: 11,
    paddingHorizontal: 16,
    borderRadius: 8,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#cbd5e1',
  },
  mainBtnActive: {
    backgroundColor: '#1d4ed8',
    borderColor: '#1d4ed8',
  },
  mainBtnText: { fontSize: 14, fontWeight: '600', color: '#1e293b' },
  mainBtnTextActive: { color: '#ffffff' },

  panel: { gap: 12 },
  subBtnRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  subBtn: {
    paddingVertical: 9,
    paddingHorizontal: 14,
    borderRadius: 8,
    backgroundColor: '#e2e8f0',
  },
  subBtnActive: {
    backgroundColor: '#0f172a',
  },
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
  helperNote: { fontSize: 13, color: '#64748b' },

  addModeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 4 },
  modeBtn: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    backgroundColor: '#f8fafc',
  },
  modeBtnActive: {
    backgroundColor: '#2563eb',
    borderColor: '#2563eb',
  },
  modeBtnText: { fontSize: 13, fontWeight: '600', color: '#334155' },
  modeBtnTextActive: { color: '#ffffff' },

  excelPickerRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  fileChosenText: { fontSize: 13, fontWeight: '600', color: '#0f172a' },
  sheetChipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  sheetChip: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    backgroundColor: '#f1f5f9',
  },
  sheetChipActive: {
    backgroundColor: '#0f172a',
    borderColor: '#0f172a',
  },
  sheetChipText: { fontSize: 12, fontWeight: '600', color: '#334155' },
  sheetChipTextActive: { color: '#ffffff' },

  excelActionBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginTop: 4,
  },
  previewCountText: { fontSize: 13, fontWeight: '600', color: '#1e293b' },
  btnDisabled: { opacity: 0.55 },

  formGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  fieldBox: { width: 170, gap: 4 },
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

  primaryBtn: {
    alignSelf: 'flex-start',
    backgroundColor: '#2563eb',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 8,
    marginTop: 6,
  },
  primaryBtnText: { color: '#ffffff', fontWeight: '600', fontSize: 14 },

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
  saveUpdateBtn: {
    backgroundColor: '#2563eb',
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 8,
  },
  saveUpdateBtnText: { color: '#ffffff', fontWeight: '600', fontSize: 13 },
});
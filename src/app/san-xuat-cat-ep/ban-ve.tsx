import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

function isPdfFile(fileName: string) {
  return fileName.toLowerCase().endsWith('.pdf');
}

export default function BanVeScreen() {
  const [files, setFiles] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    const loadFiles = async () => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await fetch('/api/san-xuat-cat-ep/drawings');
        const data = await res.json();
        if (!res.ok) {
          setErrorMsg(data.error || 'Không thể tải danh sách bản vẽ');
          return;
        }
        const list: string[] = Array.isArray(data.files) ? data.files : [];
        setFiles(list);
      } catch {
        setErrorMsg('Lỗi kết nối tới máy chủ');
      } finally {
        setLoading(false);
      }
    };

    loadFiles();
  }, []);

  const filteredFiles = useMemo(() => {
    const raw = search.toLowerCase();
    const endsWithSpace = raw.endsWith(' ');
    const key = raw.trim();
    if (!key) return files;

    return files.filter((name) => {
      const target = name.toLowerCase();
      return endsWithSpace ? target === key : target.includes(key);
    });
  }, [files, search]);

  const handleSelectFile = (name: string) => {
    setSelectedFile(name);
    setZoom(1);
  };

  const fileUrl = selectedFile
    ? `/api/san-xuat-cat-ep/drawings/file?name=${encodeURIComponent(selectedFile)}`
    : null;

  return (
    <View style={styles.page}>
      {/* Cột danh sách thu gọn bên trái */}
      <View style={styles.sideList}>
        <View style={styles.sideHeader}>
          <Text style={styles.sideHeaderIcon}>🖨</Text>
          <Text style={styles.sideHeaderTitle}>BẢN VẼ</Text>
        </View>

        <View style={styles.searchBoxWrap}>
          <TextInput
            style={styles.searchInput}
            placeholder="Tên bản vẽ..."
            placeholderTextColor="#9ca3af"
            value={search}
            onChangeText={setSearch}
            autoCapitalize="none"
          />
        </View>

        {loading ? (
          <View style={styles.centerState}>
            <ActivityIndicator size="small" color="#2563eb" />
          </View>
        ) : errorMsg ? (
          <View style={styles.centerState}>
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        ) : (
          <ScrollView style={styles.listScroll} showsVerticalScrollIndicator>
            {filteredFiles.map((name) => {
              const active = name === selectedFile;
              const pdf = isPdfFile(name);
              return (
                <TouchableOpacity
                  key={name}
                  style={[styles.rowItem, active && styles.rowItemActive]}
                  onPress={() => handleSelectFile(name)}
                  activeOpacity={0.7}
                >
                  <Text style={styles.fileIcon}>{pdf ? '📄' : '🖼'}</Text>
                  <Text
                    style={[styles.fileText, active && styles.fileTextActive]}
                    numberOfLines={2}
                  >
                    {name}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        )}
      </View>

      {/* Vùng xem bản vẽ chính */}
      <View style={styles.viewer}>
        {!selectedFile || !fileUrl ? (
          <Text style={styles.placeholderText}>
            Chọn một bản vẽ từ danh sách để xem nội dung
          </Text>
        ) : Platform.OS === 'web' ? (
          isPdfFile(selectedFile) ? (
            <iframe
              key={fileUrl}
              src={`${fileUrl}#toolbar=0&navpanes=0`}
              title={selectedFile}
              style={{
                width: '100%',
                height: '100%',
                border: 'none',
                backgroundColor: '#ffffff',
              }}
            />
          ) : (
            <div
              style={{
                width: '100%',
                height: '100%',
                overflow: 'auto',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 16,
                boxSizing: 'border-box',
              }}
              onWheel={(e) => {
                e.preventDefault();
                setZoom((prev) =>
                  e.deltaY < 0
                    ? Math.min(6, Number((prev + 0.15).toFixed(2)))
                    : Math.max(0.25, Number((prev - 0.15).toFixed(2)))
                );
              }}
            >
              <img
                src={fileUrl}
                alt={selectedFile}
                onDoubleClick={() => setZoom((z) => (z === 1 ? 2 : 1))}
                style={{
                  transform: `scale(${zoom})`,
                  transformOrigin: 'center center',
                  transition: 'transform 0.1s ease-out',
                  maxWidth: '100%',
                  maxHeight: '100%',
                  objectFit: 'contain',
                  backgroundColor: '#ffffff',
                }}
              />
            </div>
          )
        ) : (
          <Text style={styles.placeholderText}>
            Xem bản vẽ trực tiếp đang hỗ trợ trên trình duyệt Web.
          </Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: {
    flex: 1,
    flexDirection: 'row',
    height: '100%',
    backgroundColor: '#525659',
  },
  sideList: {
    width: 164,
    backgroundColor: '#ffffff',
    borderRightWidth: 1,
    borderRightColor: '#d1d5db',
    flexDirection: 'column',
  },
  sideHeader: {
    backgroundColor: '#2c3e50',
    paddingVertical: 12,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sideHeaderIcon: {
    fontSize: 13,
    color: '#ffffff',
  },
  sideHeaderTitle: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  searchBoxWrap: {
    padding: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#e5e7eb',
    backgroundColor: '#ffffff',
  },
  searchInput: {
    borderWidth: 1,
    borderColor: '#d1d5db',
    borderRadius: 4,
    paddingVertical: 6,
    paddingHorizontal: 8,
    fontSize: 12,
    color: '#111827',
    backgroundColor: '#ffffff',
  },
  listScroll: {
    flex: 1,
  },
  rowItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#f3f4f6',
    backgroundColor: '#ffffff',
  },
  rowItemActive: {
    backgroundColor: '#dbeafe',
  },
  fileIcon: {
    fontSize: 12,
    marginTop: 1,
  },
  fileText: {
    flex: 1,
    fontSize: 12,
    color: '#1f2937',
    lineHeight: 16,
  },
  fileTextActive: {
    color: '#1e3a8a',
    fontWeight: '700',
  },
  centerState: {
    padding: 16,
    alignItems: 'center',
  },
  errorText: {
    fontSize: 11,
    color: '#dc2626',
    textAlign: 'center',
  },
  viewer: {
    flex: 1,
    backgroundColor: '#525659',
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  placeholderText: {
    color: '#e5e7eb',
    fontSize: 15,
    textAlign: 'center',
    padding: 20,
  },
});
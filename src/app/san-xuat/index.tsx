import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import {
    Alert,
    FlatList,
    Platform,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';

type ProductionItem = {
  id: number;
  code: string;
  product_name: string;
  quantity: number;
  status: string;
  created_at: string;
};

export default function SanXuatScreen() {
  const [items, setItems] = useState<ProductionItem[]>([]);
  const [code, setCode] = useState('');
  const [productName, setProductName] = useState('');
  const [quantity, setQuantity] = useState('');
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  const loadItems = async () => {
    const res = await fetch('/api/san-xuat/items');
    const data = await res.json();
    if (res.ok && Array.isArray(data.items)) {
      setItems(data.items as ProductionItem[]);
    }
  };

  useEffect(() => {
    loadItems();
  }, []);

  const handleAdd = async () => {
    if (!code.trim() || !productName.trim()) {
      if (Platform.OS === 'web') alert('Nhập mã lệnh và tên sản phẩm');
      else Alert.alert('Thông báo', 'Nhập mã lệnh và tên sản phẩm');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/san-xuat/items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: code.trim(),
          product_name: productName.trim(),
          quantity: Number(quantity) || 0,
          status: 'Đang làm',
        }),
      });

      if (res.ok) {
        setCode('');
        setProductName('');
        setQuantity('');
        await loadItems();
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Bộ phận Sản xuất</Text>
        <TouchableOpacity onPress={() => router.back()}>
          <Text style={styles.backText}>← Trang chủ</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.form}>
        <TextInput
          style={styles.input}
          placeholder="Mã lệnh / Mã lô (VD: SX-01)"
          value={code}
          onChangeText={setCode}
        />
        <TextInput
          style={styles.input}
          placeholder="Tên sản phẩm"
          value={productName}
          onChangeText={setProductName}
        />
        <TextInput
          style={styles.input}
          placeholder="Số lượng"
          value={quantity}
          onChangeText={setQuantity}
          keyboardType="numeric"
        />
        <TouchableOpacity style={styles.btn} onPress={handleAdd} disabled={loading}>
          <Text style={styles.btnText}>{loading ? 'Đang lưu...' : '+ Thêm thông tin sản xuất'}</Text>
        </TouchableOpacity>
      </View>

      <FlatList
        data={items}
        keyExtractor={(item) => String(item.id)}
        renderItem={({ item }) => (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{item.code} - {item.product_name}</Text>
            <Text>Số lượng: {item.quantity} | Trạng thái: {item.status}</Text>
          </View>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 20, backgroundColor: '#f7f8fa' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
  title: { fontSize: 22, fontWeight: 'bold' },
  backText: { color: '#007AFF', fontSize: 16 },
  form: { backgroundColor: '#fff', padding: 14, borderRadius: 10, marginBottom: 16, gap: 10 },
  input: { borderWidth: 1, borderColor: '#ddd', borderRadius: 8, padding: 10, backgroundColor: '#fff' },
  btn: { backgroundColor: '#007AFF', padding: 12, borderRadius: 8, alignItems: 'center' },
  btnText: { color: '#fff', fontWeight: '600' },
  card: { backgroundColor: '#fff', padding: 14, borderRadius: 10, marginBottom: 10 },
  cardTitle: { fontWeight: 'bold', fontSize: 16, marginBottom: 4 },
});

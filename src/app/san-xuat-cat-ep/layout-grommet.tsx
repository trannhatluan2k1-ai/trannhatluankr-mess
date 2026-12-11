import { StyleSheet, Text, View } from 'react-native';

export default function LayoutGrommetScreen() {
  return (
    <View style={styles.container}>
      <Text style={styles.heading}>Layout Grommet</Text>
      <Text style={styles.sub}>Chức năng đang ở trạng thái ban đầu.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 24 },
  heading: { fontSize: 22, fontWeight: '700', color: '#0f172a', marginBottom: 8 },
  sub: { fontSize: 14, color: '#64748b' },
});

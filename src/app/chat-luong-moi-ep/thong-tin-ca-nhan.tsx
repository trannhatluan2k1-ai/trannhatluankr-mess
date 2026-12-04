import PersonalAccountForm from '@/components/PersonalAccountForm';
import { View } from 'react-native';

export default function ThongTinCaNhanScreen() {
  return (
    <View style={{ flex: 1, padding: 20, backgroundColor: '#f8fafc' }}>
      <PersonalAccountForm />
    </View>
  );
}

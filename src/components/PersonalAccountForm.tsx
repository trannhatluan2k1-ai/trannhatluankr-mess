import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { clearAuthSession } from '@/lib/auth';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

type Profile = { username: string; displayName: string; isAdmin: boolean };

export default function PersonalAccountForm() {
  const router = useRouter();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await authenticatedFetch('/api/account/profile', { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || 'Không tải được thông tin cá nhân');
        return;
      }
      const next: Profile = data.profile;
      setProfile(next);
      setUsername(next.username);
      setDisplayName(next.displayName);
    } catch {
      setError('Lỗi kết nối khi tải thông tin cá nhân');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void loadProfile(), 0);
    return () => clearTimeout(timer);
  }, [loadProfile]);

  const saveProfile = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await authenticatedFetch('/api/account/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, displayName, currentPassword, newPassword }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || 'Không cập nhật được thông tin cá nhân');
        return;
      }
      setNotice('Đã cập nhật thông tin cá nhân.');
      setCurrentPassword('');
      setNewPassword('');
      setShowNewPassword(false);
      if (data.requiresRelogin) {
        await clearAuthSession();
        router.replace('/login');
        return;
      }
      await loadProfile();
    } catch {
      setError('Lỗi kết nối khi cập nhật thông tin cá nhân');
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.heading}>
        <Text style={styles.title}>Thông tin cá nhân</Text>
        <Text style={styles.description}>
          Đổi tên đăng nhập hoặc mật khẩu sẽ kết thúc phiên đăng nhập hiện tại. Mật khẩu cũ không
          được lưu hoặc hiển thị dưới dạng có thể đọc lại.
        </Text>
      </View>
      {loading ? (
        <ActivityIndicator size="large" color="#2563eb" />
      ) : (
        <View style={styles.card}>
          {profile?.isAdmin ? (
            <Text style={styles.adminBadge}>ADMIN · TÀI KHOẢN DUY NHẤT</Text>
          ) : null}
          <Text style={styles.label}>Tên người dùng</Text>
          <TextInput
            value={displayName}
            onChangeText={setDisplayName}
            placeholder="Tên người dùng"
            style={styles.input}
          />
          <Text style={styles.label}>Tên đăng nhập</Text>
          <TextInput
            value={username}
            onChangeText={setUsername}
            placeholder="Tên đăng nhập"
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.input}
          />
          <View style={styles.passwordHeading}>
            <Text style={styles.label}>Đổi mật khẩu</Text>
            <Text style={styles.helper}>Để trống nếu không muốn đổi</Text>
          </View>
          <TextInput
            value={currentPassword}
            onChangeText={setCurrentPassword}
            placeholder="Mật khẩu hiện tại"
            secureTextEntry
            autoCapitalize="none"
            style={styles.input}
          />
          <View style={styles.passwordRow}>
            <TextInput
              value={newPassword}
              onChangeText={setNewPassword}
              placeholder="Mật khẩu mới (ít nhất 8 ký tự)"
              secureTextEntry={!showNewPassword}
              autoCapitalize="none"
              style={[styles.input, styles.passwordInput]}
            />
            <Pressable
              accessibilityRole="button"
              onPress={() => setShowNewPassword((visible) => !visible)}
              style={styles.visibilityButton}
            >
              <Text style={styles.visibilityText}>{showNewPassword ? 'Ẩn' : 'Hiện'}</Text>
            </Pressable>
          </View>
          {error ? <Text style={styles.error}>{error}</Text> : null}
          {notice ? <Text style={styles.notice}>{notice}</Text> : null}
          <Pressable
            accessibilityRole="button"
            disabled={
              saving ||
              !username.trim() ||
              !displayName.trim() ||
              (Boolean(newPassword) && newPassword.length < 8)
            }
            onPress={() => void saveProfile()}
            style={[
              styles.saveButton,
              (saving ||
                !username.trim() ||
                !displayName.trim() ||
                (Boolean(newPassword) && newPassword.length < 8)) &&
                styles.disabled,
            ]}
          >
            <Text style={styles.saveButtonText}>
              {saving ? 'Đang lưu...' : 'Lưu thông tin'}
            </Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 14 },
  heading: { gap: 5 },
  title: { color: '#0f172a', fontSize: 22, fontWeight: '700' },
  description: { color: '#64748b', fontSize: 13, lineHeight: 19 },
  card: {
    maxWidth: 620,
    gap: 9,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 12,
    backgroundColor: '#ffffff',
  },
  adminBadge: { color: '#b45309', fontSize: 10, fontWeight: '800' },
  label: { color: '#334155', fontSize: 12, fontWeight: '700' },
  input: {
    minHeight: 42,
    paddingHorizontal: 11,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    backgroundColor: '#ffffff',
    color: '#0f172a',
    fontSize: 13,
  },
  passwordRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  passwordInput: { flex: 1 },
  visibilityButton: {
    minHeight: 42,
    minWidth: 42,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    backgroundColor: '#ffffff',
  },
  visibilityText: { color: '#475569', fontSize: 11, fontWeight: '700' },
  passwordHeading: { gap: 2, marginTop: 4 },
  helper: { color: '#64748b', fontSize: 11 },
  error: { padding: 9, borderRadius: 7, color: '#991b1b', backgroundColor: '#fee2e2', fontSize: 12 },
  notice: { padding: 9, borderRadius: 7, color: '#166534', backgroundColor: '#dcfce7', fontSize: 12 },
  saveButton: {
    minHeight: 42,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 5,
    borderRadius: 8,
    backgroundColor: '#2563eb',
  },
  saveButtonText: { color: '#ffffff', fontSize: 13, fontWeight: '700' },
  disabled: { opacity: 0.5 },
});

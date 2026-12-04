import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { clearAuthSession } from '@/lib/auth';
import { DEPARTMENTS, DepartmentId } from '@/lib/departments';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

type Account = {
  id: number;
  username: string;
  displayName: string;
  isAdmin: boolean;
  isLocked: boolean;
  departments: DepartmentId[];
  createdAt: string;
};
type AccountDraft = {
  username: string;
  displayName: string;
  newPassword: string;
  departments: DepartmentId[];
};

const API_URL = '/api/admin/accounts';

function makeDraft(account: Account): AccountDraft {
  return {
    username: account.username,
    displayName: account.displayName,
    newPassword: '',
    departments: account.departments,
  };
}

export default function AccountPanel() {
  const router = useRouter();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [drafts, setDrafts] = useState<Record<number, AccountDraft>>({});
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [departments, setDepartments] = useState<DepartmentId[]>([DEPARTMENTS[0].value]);
  const [search, setSearch] = useState('');
  const [expandedAccountId, setExpandedAccountId] = useState<number | null>(null);
  const [showCreatePassword, setShowCreatePassword] = useState(false);
  const [showResetPasswordId, setShowResetPasswordId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadAccounts = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await authenticatedFetch(API_URL, { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || 'Không tải được tài khoản');
        return;
      }
      const rows: Account[] = Array.isArray(data.users) ? data.users : [];
      setAccounts(rows);
      setDrafts(Object.fromEntries(rows.map((account) => [account.id, makeDraft(account)])));
    } catch {
      setError('Lỗi kết nối khi tải danh sách tài khoản');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void loadAccounts(), 0);
    return () => clearTimeout(timer);
  }, [loadAccounts]);

  const updateDraft = (id: number, patch: Partial<AccountDraft>) => {
    setDrafts((current) => ({
      ...current,
      [id]: { ...current[id], ...patch },
    }));
  };

  const toggleDepartment = (
    selected: DepartmentId[],
    value: DepartmentId,
    update: (next: DepartmentId[]) => void
  ) => {
    update(
      selected.includes(value)
        ? selected.filter((item) => item !== value)
        : [...selected, value]
    );
  };

  const createAccount = async () => {
    if (creating) return;
    setCreating(true);
    setError('');
    setNotice('');
    try {
      const response = await authenticatedFetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, departments }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || 'Không tạo được tài khoản');
        return;
      }
      setUsername('');
      setPassword('');
      setShowCreatePassword(false);
      setNotice(`Đã tạo tài khoản ${data.username}. Tên người dùng mặc định bằng tên đăng nhập.`);
      await loadAccounts();
    } catch {
      setError('Lỗi kết nối khi tạo tài khoản');
    } finally {
      setCreating(false);
    }
  };

  const saveAccount = async (account: Account) => {
    const draft = drafts[account.id];
    if (!draft || savingId !== null) return;
    setSavingId(account.id);
    setError('');
    setNotice('');
    try {
      const response = await authenticatedFetch(API_URL, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: account.id,
          username: draft.username,
          displayName: draft.displayName,
          newPassword: draft.newPassword,
          departments: account.isAdmin ? [] : draft.departments,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || `Không cập nhật được ${account.username}`);
        return;
      }
      setNotice(`Đã cập nhật tài khoản ${data.username}.`);
      setShowResetPasswordId(null);
      if (data.requiresRelogin) {
        await clearAuthSession();
        router.replace('/login');
        return;
      }
      await loadAccounts();
    } catch {
      setError('Lỗi kết nối khi cập nhật tài khoản');
    } finally {
      setSavingId(null);
    }
  };

  const toggleLock = async (account: Account) => {
    setSavingId(account.id);
    setError('');
    setNotice('');
    try {
      const response = await authenticatedFetch(API_URL, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: account.id, isLocked: !account.isLocked }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || 'Không cập nhật được trạng thái tài khoản');
        return;
      }
      setNotice(account.isLocked ? 'Đã mở khóa tài khoản.' : 'Đã khóa tài khoản.');
      await loadAccounts();
    } catch {
      setError('Lỗi kết nối khi đổi trạng thái tài khoản');
    } finally {
      setSavingId(null);
    }
  };

  const deleteAccount = async (account: Account) => {
    setSavingId(account.id);
    setError('');
    setNotice('');
    try {
      const response = await authenticatedFetch(`${API_URL}?id=${account.id}`, {
        method: 'DELETE',
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || 'Không xóa được tài khoản');
        return;
      }
      setNotice(`Đã xóa tài khoản ${account.username}.`);
      await loadAccounts();
    } catch {
      setError('Lỗi kết nối khi xóa tài khoản');
    } finally {
      setSavingId(null);
    }
  };

  const confirmDelete = async (account: Account) => {
    if (Platform.OS === 'web') {
      if (window.confirm(`Xóa tài khoản "${account.username}"?`)) {
        await deleteAccount(account);
      }
      return;
    }
    Alert.alert('Xóa tài khoản', `Xóa tài khoản "${account.username}"?`, [
      { text: 'Hủy', style: 'cancel' },
      { text: 'Xóa', style: 'destructive', onPress: () => void deleteAccount(account) },
    ]);
  };

  const normalizedSearch = search.trim().toLowerCase();
  const filteredAccounts = accounts.filter(
    (account) =>
      account.displayName.toLowerCase().includes(normalizedSearch) ||
      account.username.toLowerCase().includes(normalizedSearch)
  );

  return (
    <View style={styles.container}>
      <View style={styles.intro}>
        <Text style={styles.title}>Quản lý tài khoản</Text>
        <Text style={styles.description}>
          Mật khẩu luôn được lưu dạng mã hóa và không hiển thị lại. Để đổi mật khẩu, nhập mật khẩu
          mới vào ô đặt lại.
        </Text>
      </View>

      <View style={styles.createCard}>
        <Text style={styles.cardTitle}>Tạo tài khoản người dùng</Text>
        <TextInput
          value={username}
          onChangeText={setUsername}
          placeholder="Tên đăng nhập"
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.input}
        />
        <View style={styles.passwordRow}>
          <TextInput
            value={password}
            onChangeText={setPassword}
            placeholder="Mật khẩu mới (ít nhất 8 ký tự)"
            secureTextEntry={!showCreatePassword}
            style={[styles.input, styles.passwordInput]}
          />
          <Pressable
            accessibilityRole="button"
            onPress={() => setShowCreatePassword((visible) => !visible)}
            style={styles.visibilityButton}
          >
            <Text style={styles.visibilityText}>{showCreatePassword ? 'Ẩn' : 'Hiện'}</Text>
          </Pressable>
        </View>
        <Text style={styles.fieldLabel}>Cho phép đăng nhập vào</Text>
        <View style={styles.departmentList}>
          {DEPARTMENTS.map((department) => {
            const selected = departments.includes(department.value);
            return (
              <Pressable
                key={department.value}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: selected }}
                onPress={() =>
                  toggleDepartment(departments, department.value, setDepartments)
                }
                style={styles.departmentOption}
              >
                <View style={[styles.checkbox, selected && styles.checkboxSelected]}>
                  {selected ? <Text style={styles.checkmark}>✓</Text> : null}
                </View>
                <Text style={styles.departmentLabel}>{department.label}</Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={styles.helper}>
          Tên người dùng ban đầu tự lấy theo tên đăng nhập; người dùng có thể tự đổi sau.
          Tài khoản mới luôn là Người dùng, không thể tạo thêm Admin.
        </Text>
        <Pressable
          accessibilityRole="button"
          disabled={creating || !username.trim() || password.length < 8 || departments.length === 0}
          onPress={() => void createAccount()}
          style={[
            styles.primaryButton,
            (creating || !username.trim() || password.length < 8 || departments.length === 0) &&
              styles.disabledButton,
          ]}
        >
          <Text style={styles.primaryButtonText}>
            {creating ? 'Đang tạo...' : 'Tạo tài khoản'}
          </Text>
        </Pressable>
      </View>

      {error ? <Text style={styles.error}>{error}</Text> : null}
      {notice ? <Text style={styles.notice}>{notice}</Text> : null}

      <View style={styles.listHeader}>
        <Text style={styles.cardTitle}>
          Tài khoản hiện có ({filteredAccounts.length}/{accounts.length})
        </Text>
        <Pressable accessibilityRole="button" onPress={() => void loadAccounts()}>
          <Text style={styles.refreshText}>Tải lại</Text>
        </Pressable>
      </View>
      <TextInput
        value={search}
        onChangeText={setSearch}
        placeholder="Tìm theo tên người dùng hoặc tên đăng nhập"
        autoCapitalize="none"
        autoCorrect={false}
        style={styles.input}
        accessibilityLabel="Tìm tài khoản theo tên người dùng hoặc tên đăng nhập"
      />
      {loading ? (
        <ActivityIndicator color="#2563eb" />
      ) : filteredAccounts.length === 0 ? (
        <Text style={styles.helper}>
          {accounts.length === 0 ? 'Chưa có tài khoản.' : 'Không tìm thấy tài khoản phù hợp.'}
        </Text>
      ) : (
        filteredAccounts.map((account) => {
          const draft = drafts[account.id] || makeDraft(account);
          const busy = savingId === account.id;
          const expanded = expandedAccountId === account.id;
          return (
            <View key={account.id} style={styles.accountCard}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                onPress={() =>
                  setExpandedAccountId((current) => (current === account.id ? null : account.id))
                }
                style={styles.accountHeader}
              >
                <View style={styles.accountIdentity}>
                  <Text style={styles.accountName}>{account.displayName}</Text>
                  <Text style={account.isAdmin ? styles.adminBadge : styles.userBadge}>
                    {account.isAdmin ? 'ADMIN · TÀI KHOẢN DUY NHẤT' : 'NGƯỜI DÙNG'}
                  </Text>
                  <Text style={styles.accountMeta}>
                    {account.isLocked ? 'Đang khóa' : 'Đang hoạt động'} · {account.username}
                  </Text>
                </View>
                <Text style={styles.expandLabel}>{expanded ? 'Ẩn chi tiết −' : 'Chi tiết +'}</Text>
              </Pressable>
              {expanded ? (
                <View style={styles.accountDetails}>
              <Text style={styles.fieldLabel}>Tên đăng nhập</Text>
              <TextInput
                value={draft.username}
                onChangeText={(value) => updateDraft(account.id, { username: value })}
                autoCapitalize="none"
                autoCorrect={false}
                style={styles.input}
              />
              <Text style={styles.fieldLabel}>Tên người dùng</Text>
              <TextInput
                value={draft.displayName}
                onChangeText={(value) => updateDraft(account.id, { displayName: value })}
                style={styles.input}
              />
              <Text style={styles.fieldLabel}>
                {account.isAdmin ? 'Đặt lại mật khẩu Admin (không bắt buộc)' : 'Đặt lại mật khẩu (không bắt buộc)'}
              </Text>
              <View style={styles.passwordRow}>
                <TextInput
                  value={draft.newPassword}
                  onChangeText={(value) => updateDraft(account.id, { newPassword: value })}
                  placeholder="Để trống nếu không đổi mật khẩu"
                  secureTextEntry={showResetPasswordId !== account.id}
                  style={[styles.input, styles.passwordInput]}
                />
                <Pressable
                  accessibilityRole="button"
                  onPress={() =>
                    setShowResetPasswordId((current) =>
                      current === account.id ? null : account.id
                    )
                  }
                  style={styles.visibilityButton}
                >
                  <Text style={styles.visibilityText}>
                    {showResetPasswordId === account.id ? 'Ẩn' : 'Hiện'}
                  </Text>
                </Pressable>
              </View>
              {!account.isAdmin ? (
                <>
                  <Text style={styles.fieldLabel}>Bộ phận được đăng nhập</Text>
                  <View style={styles.departmentList}>
                    {DEPARTMENTS.map((department) => {
                      const selected = draft.departments.includes(department.value);
                      return (
                        <Pressable
                          key={department.value}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: selected }}
                          onPress={() =>
                            updateDraft(account.id, {
                              departments: selected
                                ? draft.departments.filter((item) => item !== department.value)
                                : [...draft.departments, department.value],
                            })
                          }
                          style={styles.departmentOption}
                        >
                          <View style={[styles.checkbox, selected && styles.checkboxSelected]}>
                            {selected ? <Text style={styles.checkmark}>✓</Text> : null}
                          </View>
                          <Text style={styles.departmentLabel}>{department.label}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </>
              ) : (
                <Text style={styles.helper}>Admin có thể đăng nhập vào mọi bộ phận.</Text>
              )}
              <View style={styles.actionRow}>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy || (Boolean(draft.newPassword) && draft.newPassword.length < 8)}
                  onPress={() => void saveAccount(account)}
                  style={[styles.primaryButton, busy && styles.disabledButton]}
                >
                  <Text style={styles.primaryButtonText}>
                    {busy ? 'Đang lưu...' : 'Lưu thay đổi'}
                  </Text>
                </Pressable>
                {!account.isAdmin ? (
                  <>
                    <Pressable
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={() => void toggleLock(account)}
                      style={styles.secondaryButton}
                    >
                      <Text style={styles.secondaryButtonText}>
                        {account.isLocked ? 'Mở khóa' : 'Khóa'}
                      </Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={() => void confirmDelete(account)}
                      style={styles.deleteButton}
                    >
                      <Text style={styles.deleteButtonText}>Xóa</Text>
                    </Pressable>
                  </>
                ) : null}
              </View>
              {account.isAdmin ? (
                <Text style={styles.helper}>
                  Không thể khóa hoặc xóa Admin duy nhất. Nếu cập nhật tài khoản Admin, phiên hiện
                  tại sẽ yêu cầu đăng nhập lại khi tên đăng nhập hoặc mật khẩu đổi.
                </Text>
              ) : null}
                </View>
              ) : null}
            </View>
          );
        })
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 12 },
  intro: { gap: 5 },
  title: { color: '#0f172a', fontSize: 18, fontWeight: '700' },
  description: { color: '#64748b', fontSize: 12, lineHeight: 18 },
  createCard: {
    gap: 9,
    padding: 14,
    borderWidth: 1,
    borderColor: '#bfdbfe',
    borderRadius: 12,
    backgroundColor: '#eff6ff',
  },
  cardTitle: { color: '#0f172a', fontSize: 14, fontWeight: '700' },
  fieldLabel: { color: '#334155', fontSize: 11, fontWeight: '700' },
  input: {
    minHeight: 40,
    paddingHorizontal: 10,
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
    minHeight: 40,
    minWidth: 42,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    backgroundColor: '#ffffff',
  },
  visibilityText: { color: '#475569', fontSize: 11, fontWeight: '700' },
  departmentList: { gap: 5 },
  departmentOption: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 30 },
  checkbox: {
    width: 18,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#94a3b8',
    borderRadius: 4,
    backgroundColor: '#ffffff',
  },
  checkboxSelected: { borderColor: '#2563eb', backgroundColor: '#2563eb' },
  checkmark: { color: '#ffffff', fontSize: 12, fontWeight: '800', lineHeight: 15 },
  departmentLabel: { flex: 1, color: '#334155', fontSize: 12 },
  helper: { color: '#64748b', fontSize: 11, lineHeight: 16 },
  primaryButton: {
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: '#2563eb',
  },
  primaryButtonText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
  disabledButton: { opacity: 0.5 },
  error: { padding: 10, borderRadius: 8, color: '#991b1b', backgroundColor: '#fee2e2', fontSize: 12 },
  notice: { padding: 10, borderRadius: 8, color: '#166534', backgroundColor: '#dcfce7', fontSize: 12 },
  listHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  refreshText: { color: '#2563eb', fontSize: 12, fontWeight: '700' },
  accountCard: {
    gap: 8,
    padding: 13,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 11,
    backgroundColor: '#ffffff',
  },
  accountHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  accountIdentity: { flex: 1, gap: 3 },
  accountName: { color: '#0f172a', fontSize: 15, fontWeight: '700' },
  accountMeta: { color: '#64748b', fontSize: 11 },
  expandLabel: { color: '#2563eb', fontSize: 11, fontWeight: '700' },
  accountDetails: { gap: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#f1f5f9' },
  adminBadge: { color: '#b45309', fontSize: 10, fontWeight: '800' },
  userBadge: { color: '#475569', fontSize: 10, fontWeight: '700' },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 3 },
  secondaryButton: {
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    backgroundColor: '#f8fafc',
  },
  secondaryButtonText: { color: '#334155', fontSize: 12, fontWeight: '700' },
  deleteButton: {
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: '#fee2e2',
  },
  deleteButtonText: { color: '#b91c1c', fontSize: 12, fontWeight: '700' },
});

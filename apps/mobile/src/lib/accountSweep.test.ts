// Account, discovery and social sweep (2 Dec 2026, docs/audit/FLOW_SWEEP_2026-12-02_ACCOUNT.md): each fix below
// is kept in place by a check on the source, the way signOutScope.test.ts guards the sign-out scope.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('own profile and the menu level on jobs done, not on the number of reviews', () => {
  for (const f of ['screens/ProfileEditScreen.tsx', 'components/AppHeader.tsx']) {
    const s = read(f);
    assert.doesNotMatch(s, /levelFor\([^)]*worker_rating_count/, f);
    assert.match(s, /levelFor\(jobsDone,/, f);
    assert.match(s, /publicProfileStats\(userId\)/, f);
  }
});

test('a failed photo upload puts the old photo back', () => {
  assert.match(read('screens/ProfileEditScreen.tsx'), /if \(before !== undefined\) setAvatar\(before\)/);
});

test('sign-out clean-up cannot stop the sign-out, and account deletion clears the device the same way', () => {
  const auth = read('providers/AuthProvider.tsx');
  const signOut = auth.slice(auth.indexOf('const signOut = useCallback'));
  assert.match(signOut, /forgetAccountOnDevice\(/);
  assert.match(signOut, /within\(callApi\('forgetPushToken'/);
  assert.ok(signOut.indexOf('forgetAccountOnDevice(') < signOut.indexOf('supabase.auth.signOut('));
  const account = read('screens/AccountScreen.tsx');
  const del = account.slice(account.indexOf('const doDelete'));
  assert.ok(del.indexOf('await deleteMyAccount()') < del.indexOf('await forgetAccountOnDevice('));
});

test('R14: a waiting reminder is cancelled on every sign-out and on account deletion, and cannot hold it up', () => {
  const auth = read('providers/AuthProvider.tsx');
  const forget = auth.slice(auth.indexOf('export async function forgetAccountOnDevice'), auth.indexOf('function within'));
  assert.match(forget, /step\('reminders', \(\) => within\(cancelScheduledReminders\(\), 3000\)\)/);
  const forced = auth.slice(auth.indexOf("event === 'SIGNED_OUT'"), auth.indexOf('// Sentry sees the account id only'));
  assert.match(forced, /void cancelScheduledReminders\(\)\.catch/);
  assert.match(read('lib/push.ts'), /cancelAllScheduledNotificationsAsync\(\)/);
  assert.match(read('lib/push.web.ts'), /export async function cancelScheduledReminders/);
});

test('R16: a session that ends on the Support page forgets what is behind it', () => {
  assert.match(read('components/SessionWatch.tsx'), /if \(screenRef\.current === 'support'\) forgetBehind\(\);\s+else reset\('splash'\);/);
  const nav = read('providers/NavProvider.tsx');
  const forget = nav.slice(nav.indexOf('const forgetBehind'), nav.indexOf('const top = '));
  assert.ok(forget.indexOf("'replace')") > 0 && forget.indexOf("'replace')") < forget.indexOf('hist.current?.forget()'));
});

test('the code, birth date and password steps send once per tap', () => {
  // The code and birth-date steps live in lib/useSignInFlow (shared by the sign-in page and the guest's post sheet).
  const flow = read('lib/useSignInFlow.ts');
  const s = read('screens/AccessScreen.tsx');
  const verify = flow.slice(flow.indexOf('const verify = async'));
  assert.match(verify.slice(0, 300), /if \(verifyInFlight\.current \|\| accepted\.current\) return;/);
  const birth = flow.slice(flow.indexOf('const confirmBirth = async'));
  assert.match(birth.slice(0, 200), /if \(busy\) return;/);
  const pw = s.slice(s.indexOf('const passwordSignIn = async'));
  assert.match(pw.slice(0, 120), /if \(pwInFlight\.current\) return;/);
});

test('the username check forgets the last answer as soon as the name changes', () => {
  const s = read('components/UsernameField.tsx');
  const effect = s.slice(s.indexOf('useEffect(() => {'));
  assert.ok(effect.indexOf('setFree(null);') < effect.indexOf('usernameAvailable(h)'));
  assert.match(effect, /\.catch\(/);
});

test('money alerts without a task open the money page; a message push opens its chat', () => {
  // The list and a tapped push share one routing (lib/openNotification.ts, poster sweep 2 Dec).
  const n = read('lib/openNotification.ts');
  for (const kind of ['payout_paid', 'payout_failed', 'wallet_refund']) assert.match(n, new RegExp(`'${kind}'`));
  assert.ok(n.indexOf("if (opensMoneyPage(n)) return go('money');") < n.indexOf('if (!n.task_id || !userId) return;'));
  assert.match(n, /if \(n\.kind === 'message'\) return go\('chat', \{ taskId: n\.task_id \}\);/);
  assert.match(read('screens/NotificationsScreen.tsx'), /openNotification\(/);
  const bridge = read('components/PushBridge.tsx');
  assert.match(bridge, /openNotification\(/);
  assert.match(bridge, /!opensMoneyPage\(target\)\) return go\('notifications'\)/);
});

test('ideas votes, comments and feedback send once per tap', () => {
  assert.match(read('screens/IdeasScreen.tsx'), /if \(voting\.current\.has\(idea\.id\)\) return;/);
  const d = read('screens/IdeaDetailScreen.tsx');
  assert.match(d, /if \(voting\.current\) return;/);
  assert.match(d, /sending\.current\) return;/);
  for (const f of ['components/FeedbackSheet.tsx', 'components/IdeaSheet.tsx']) assert.match(read(f), /if \(sending\.current\) return;/, f);
});

test('a guest after sign-out does not keep the last account’s tab badge', () => {
  for (const f of ['components/BottomTabBar.tsx', 'components/SideNav.tsx']) {
    assert.match(read(f), /if \(!userId\) \{[\s\S]{0,120}setWaiting\(0\);/, f);
  }
});

// 13 Dec 2026, holes H97 and H98: a task page never keeps the last task's state, and Earn drops a late load.
test('Active and Manage are keyed by the task and drop a late answer for an older read', () => {
  for (const [screen, hook] of [
    ['screens/ActiveScreen.tsx', 'screens/active/useActiveState.tsx'],
    ['screens/TaskManageScreen.tsx', 'screens/taskManage/useTaskManageState.ts'],
  ]) {
    assert.match(read(screen), /Body key=\{typeof params\.taskId === 'string' \? params\.taskId : ''\}/, screen);
    const h = read(hook);
    assert.match(h, /const loadSeq = useRef\(0\)/, hook);
    assert.match(h, /if \(my !== loadSeq\.current\) return;/, hook);
  }
});

test('Earn Home load checks alive before it sets state', () => {
  const s = read('components/homeSections/EarnTop.tsx');
  assert.match(s, /async \(alive: \(\) => boolean\) =>/);
  assert.ok((s.match(/if \(!alive\(\)\) return;/g) ?? []).length >= 3);
});

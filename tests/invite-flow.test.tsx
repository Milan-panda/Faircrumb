// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
const mock = vi.hoisted(() => ({ ledger: {} as any, rpc: vi.fn(), respond: vi.fn(), retry: vi.fn() }));
vi.mock('../src/lib/store', () => ({ useLedger: () => mock.ledger }));
vi.mock('../src/lib/supabase', () => ({ supabase: { rpc: mock.rpc } }));
vi.mock('../src/lib/admin', () => ({ useAdminAccess: () => ({ allowed: false }) }));
vi.mock('../src/lib/notifications', () => ({ useNotifications: () => ({ feed: { items: [], unread: 0 }, loading: false, error: '', retry: mock.retry }) }));
import App from '../src/App';

let root: Root, host: HTMLDivElement;
const token = 'a'.repeat(48);
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  localStorage.clear();
  vi.resetAllMocks();
  history.replaceState(null, '', '/#group-invite=' + token);
  mock.ledger = { ready: true, profile: null, groups: [], demo: false, online: true, pending: [], security: { checking: false, email: '', pendingEmail: '', hasPassword: false }, error: '', respondToInvitation: mock.respond };
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  history.replaceState(null, '', '/');
});

it('asks signed-out recipients for email and password before looking up the link', async () => {
  await act(async () => root.render(<App />));
  expect(host.textContent).toContain('using the email this group invitation was sent to');
  expect(host.querySelector('input[type=email]')).toBeTruthy();
  expect(host.querySelector('input[type=password]')).toBeTruthy();
  expect(mock.rpc).toHaveBeenCalledWith('preview_email_invite', { p_token: token });
});

it('previews the invitation and joins only after the recipient accepts', async () => {
  mock.ledger.profile = { id: 'recipient', name: 'Recipient' };
  mock.rpc.mockResolvedValue({ data: { id: 'invite', groupId: 'trip', inviterName: 'Alex', groupName: 'Trip', accepted: false }, error: null });
  mock.respond.mockResolvedValue('trip');
  await act(async () => root.render(<App />));
  expect(mock.rpc).toHaveBeenCalledWith('open_email_invite', { p_token: token });
  expect(host.textContent).toContain('Invitation to Trip');
  expect(mock.respond).not.toHaveBeenCalled();
  const accept = Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Accept invitation')!;
  await act(async () => accept.click());
  expect(mock.respond).toHaveBeenCalledWith('invite', true);
  expect(location.hash).toBe('');
});

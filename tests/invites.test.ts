// @vitest-environment happy-dom
import { it, expect } from 'vitest';
import { readInviteLink, inviteUrl, clearInviteLink } from '../src/lib/invites';

const token = 'a'.repeat(48);

it('keeps the secret in the group invite fragment', () => {
  const link = new URL(inviteUrl(token));
  expect(link.search).toBe('');
  expect(readInviteLink(link.hash)).toBe(token);
  expect(readInviteLink('#person-invite=' + token)).toBeNull();
  expect(readInviteLink('#access_token=auth')).toBeNull();
});

it('removes only the group invite parameter', () => {
  history.replaceState(null, '', '/?account=setup#group-invite=' + token + '&other=value');
  clearInviteLink();
  expect(location.search).toBe('?account=setup');
  expect(location.hash).toBe('#other=value');
});

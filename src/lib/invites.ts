import { supabase } from './supabase';
import type { Group } from './domain';

export type CreatedInvite = { id: string; token: string; email: string; expiresAt: string };
export type GroupInvite = { id: string; groupId: string; groupName: string; inviterName: string; expiresAt: string; accepted: boolean };
export type EmailInvitePreview = { status: 'active' | 'expired' | 'revoked' | 'declined' | 'accepted' | 'invalid'; email?: string; groupName?: string; inviterName?: string; expiresAt?: string };
export type GroupAcceptance = { group: Group; groupId: string };

export function readInviteLink(hash = window.location.hash) {
  return new URLSearchParams(hash.slice(1)).get('group-invite');
}

export function inviteUrl(token: string) {
  const url = new URL(window.location.pathname, window.location.origin);
  url.hash = new URLSearchParams({ 'group-invite': token }).toString();
  return url.href;
}

export function clearInviteLink() {
  const url = new URL(window.location.href);
  const params = new URLSearchParams(url.hash.slice(1));
  params.delete('group-invite');
  url.hash = params.toString();
  history.replaceState(null, '', url.pathname + url.search + url.hash);
}

export async function inviteRpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Connect Supabase to use invitations.');
  if (!navigator.onLine) throw new Error('Connect to the internet to use invitations.');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw error;
  return data as T;
}

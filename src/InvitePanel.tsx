import { useEffect, useState, type FormEvent } from 'react';
import { Copy, Link, Share2 } from 'lucide-react';
import { Field } from './components';
import { inviteRpc, inviteUrl, type CreatedInvite } from './lib/invites';

type LinkStatus = { id: string; email: string; createdAt: string; expiresAt: string; status: string };
const tokenStorageKey = (groupId: string) => `faircrumb-email-invite-links-${groupId}`;

function readTokens(groupId: string): Record<string, string> {
  try { const value = JSON.parse(localStorage.getItem(tokenStorageKey(groupId)) || '{}'); return value && typeof value === 'object' ? value : {}; }
  catch { return {}; }
}

export default function InvitePanel({ groupId, enabled }: { groupId: string; enabled: boolean }) {
  const [email, setEmail] = useState('');
  const [invite, setInvite] = useState<CreatedInvite | null>(null);
  const [links, setLinks] = useState<LinkStatus[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [version, setVersion] = useState(0);
  const [localTokens, setLocalTokens] = useState<Record<string, string>>(() => readTokens(groupId));

  useEffect(() => { setLocalTokens(readTokens(groupId)); }, [groupId]);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void inviteRpc<LinkStatus[]>('list_email_invites', { p_group: groupId })
      .then(data => { if (active) setLinks(data); })
      .catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [groupId, enabled, version]);

  async function changeInvitation(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
      setVersion(v => v + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function create(event: FormEvent) {
    event.preventDefault();
    void changeInvitation(async () => {
      const created = await inviteRpc<CreatedInvite>('create_email_invite', { p_group: groupId, p_email: email });
      setInvite(created);
      const next = { ...readTokens(groupId), [created.id]: created.token };
      try { localStorage.setItem(tokenStorageKey(groupId), JSON.stringify(next)); setLocalTokens(next); }
      catch { setError('The invitation was created, but this device could not remember the link. Copy or share it now.'); }
      setCopied(false);
    });
  }

  async function copy(url: string) {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setError('');
    } catch { setError('Select the link above and copy it manually.'); }
  }

  async function share(url: string, recipient: string) {
    if (!navigator.share) {
      try {
        if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
        await navigator.clipboard.writeText(url);
        setCopied(true);
        setError('Sharing is unavailable here, so the link was copied instead.');
      } catch { setError('Sharing and clipboard are unavailable here. Select the link and copy it manually.'); }
      return;
    }
    try {
      await navigator.share({ title: 'Join my group on faircrumb', text: `You’re invited to join my faircrumb group. Invitation for ${recipient}.`, url });
      setError('');
    } catch (e) {
      if ((e as { name?: string }).name !== 'AbortError') setError((e as Error).message || 'Could not open the share menu.');
    }
  }

  function saveToken(id: string, token: string | null) {
    const next = { ...readTokens(groupId) };
    if (token) next[id] = token; else delete next[id];
    localStorage.setItem(tokenStorageKey(groupId), JSON.stringify(next));
    setLocalTokens(next);
  }

  const url = invite ? inviteUrl(invite.token) : '';
  return <div className="form-stack">
    <p className="modal-intro">Enter the recipient’s email and share the link with them. They can also respond in Splito after verifying that email.</p>
    {!enabled && <p className="helper">Connect to the internet and let this group finish syncing to create an invitation.</p>}
    <form className="form-stack" onSubmit={create}>
      <Field label="Recipient email">
        <input required type="email" maxLength={254} value={email} onChange={e => setEmail(e.target.value)} />
      </Field>
      <button type="submit" className="button primary full" disabled={!enabled || busy}><Link size={16} />Create invite link</button>
    </form>
    {error && <p className="form-error" role="alert">{error}</p>}
    {invite && <div className="invite-result">
      <strong>Invitation for {invite.email}</strong>
      <Field label="Invite link">
        <input readOnly value={url} onFocus={e => e.currentTarget.select()} />
      </Field>
      <small>Expires {new Date(invite.expiresAt).toLocaleString()}</small>
      <div className="row"><button type="button" className="button" onClick={() => void copy(url)}><Copy size={15} />{copied ? 'Copied' : 'Copy invite link'}</button>
        <button type="button" className="button primary" onClick={() => void share(url, invite.email)}><Share2 size={15} />Share invite</button></div>
    </div>}
    {!!links.length && <details className="invite-links">
      <summary>Invitations you sent <span>({links.length})</span></summary>
      {links.map(link => <div className="invite-link-row" key={link.id}>
        <span>{link.email} · {link.status}<small>Expires {new Date(link.expiresAt).toLocaleDateString()}</small></span>
        {link.status === 'active' && localTokens[link.id] && <>
          <button type="button" className="text-button" onClick={() => void copy(inviteUrl(localTokens[link.id]))}><Copy size={14} />Copy link</button>
          <button type="button" className="text-button" onClick={() => void share(inviteUrl(localTokens[link.id]), link.email)}><Share2 size={14} />Share</button>
        </>}
        {link.status === 'active' && !localTokens[link.id] && <button type="button" className="text-button" disabled={!enabled || busy} title="Creates a new link and revokes the current one" onClick={() => void changeInvitation(async () => {
          setEmail(link.email);
          const created = await inviteRpc<CreatedInvite>('create_email_invite', { p_group: groupId, p_email: link.email });
          saveToken(created.id, created.token);
          setInvite(created);
          setCopied(false);
        })}>Create replacement link</button>}
        {link.status === 'active' && <button type="button" className="text-button danger" disabled={!enabled || busy} onClick={() => void changeInvitation(async () => {
          await inviteRpc('revoke_email_invite', { p_invite: link.id });
          saveToken(link.id, null);
          if (invite?.id === link.id) setInvite(null);
        })}>Revoke</button>}
      </div>)}
    </details>}
  </div>;
}

import { useEffect, useState, type FormEvent } from 'react';
import { Copy, Link } from 'lucide-react';
import { Field } from './components';
import { inviteRpc, inviteUrl, type CreatedInvite } from './lib/invites';

type LinkStatus = { id: string; email: string; createdAt: string; expiresAt: string; status: string };

export default function InvitePanel({ groupId, enabled }: { groupId: string; enabled: boolean }) {
  const [email, setEmail] = useState('');
  const [invite, setInvite] = useState<CreatedInvite | null>(null);
  const [links, setLinks] = useState<LinkStatus[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [version, setVersion] = useState(0);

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
      setInvite(await inviteRpc<CreatedInvite>('create_email_invite', { p_group: groupId, p_email: email }));
      setCopied(false);
    });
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
      <button type="button" className="button" onClick={() => {
        void (navigator.clipboard?.writeText(url) ?? Promise.reject(new Error('Clipboard unavailable')))
          .then(() => setCopied(true)).catch(() => setError('Select the link above and copy it manually.'));
      }}><Copy size={15} />{copied ? 'Copied' : 'Copy invite link'}</button>
    </div>}
    {!!links.length && <div className="invite-links">
      <h3>Invitations you sent</h3>
      {links.map(link => <div key={link.id}>
        <span>{link.email} · {link.status}</span>
        {link.status === 'active' && <button type="button" className="text-button danger" disabled={!enabled || busy} onClick={() => void changeInvitation(async () => {
          await inviteRpc('revoke_email_invite', { p_invite: link.id });
          if (invite?.id === link.id) setInvite(null);
        })}>Revoke</button>}
      </div>)}
    </div>}
  </div>;
}

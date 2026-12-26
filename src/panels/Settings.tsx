import { useState } from 'react';
import type { Cloud, SyncState } from '../data/cloud';
import type { Kept } from '../data/keep';
import { readTheme, saveTheme, type ThemeChoice } from '../data/theme';
import { Dialog } from '../ui/Dialog';
import { CheckField, Choice } from '../ui/fields';
import { Section } from '../ui/parts';

export const HELP = '/convert/documentation/';

/** Google's sign-in window has to open straight from the click, so the sync code is fetched once this part is opened. */
function Sync({ sync, cloud, loadCloud }: { sync: SyncState; cloud: Cloud | null; loadCloud: () => void }) {
  const signedIn = sync.status === 'syncing' || sync.status === 'synced' || sync.status === 'offline';
  return (
    <Section title="Sync" note="Syncing setups between devices is only set up for the site owner. For everyone else they stay in this browser. Files are never synced.">
      {sync.status === 'problem' && <p className="notice notice-danger" role="alert">{sync.message}</p>}
      {signedIn && <p role="status">{sync.status === 'synced' ? 'Your setups are synced.' : sync.status === 'offline' ? 'You’re offline. Setups are saved here and sync when you’re back.' : 'Syncing.'}</p>}
      {!signedIn && (
        <details className="more" onToggle={(event) => { if (event.currentTarget.open) loadCloud(); }}>
          <summary>I’m the site owner</summary>
          <button type="button" className="btn" disabled={!cloud} onClick={() => void cloud?.signIn()}>Sign in with Google</button>
        </details>
      )}
      {(signedIn || sync.status === 'problem') && <div className="buttons"><button type="button" className="btn" disabled={!cloud} onClick={() => void cloud?.signOut()}>Sign out</button></div>}
      {signedIn && <p className="section-note">Signing out here also signs you out of the other harsh.bet apps in this browser. Your setups stay on this device.</p>}
    </Section>
  );
}

const KEEP: Record<Kept, string> = {
  yes: 'They stay in this browser until you close them. Turn this off on a shared computer.',
  large: 'What is open now is too large to keep.',
  blocked: 'This browser is blocking storage, so what is open now won’t be here next time.',
};

export function SettingsDialog({ keep, onKeep, kept, onForget, sync, cloud, loadCloud, onClose }: {
  keep: boolean; onKeep: (keep: boolean) => void; kept: Kept; onForget: () => void; sync: SyncState; cloud: Cloud | null; loadCloud: () => void; onClose: () => void;
}) {
  const [theme, setTheme] = useState<ThemeChoice>(readTheme);
  return (
    <Dialog title="Settings" onClose={onClose} actions={<button type="button" className="btn push" onClick={onClose}>Close</button>}>
      <Section title="Look">
        <Choice label="Theme" hideLabel value={theme} onChange={(next) => { setTheme(next); saveTheme(next); }} options={[['system', 'Same as device'], ['light', 'Light'], ['dark', 'Dark']]} />
      </Section>
      <Section title="Your files" note="Files are read in this browser. They are never uploaded.">
        <CheckField label="Keep open files for my next visit" hint={KEEP[keep ? kept : 'yes']} checked={keep} onChange={onKeep} />
        <div className="buttons"><button type="button" className="btn" onClick={onForget}>Close every file and clear past downloads</button></div>
      </Section>
      <Sync sync={sync} cloud={cloud} loadCloud={loadCloud} />
      <Section title="More">
        <p><a href={HELP}>Help</a></p>
        <p><a href="/apps/">All apps on harsh.bet</a></p>
      </Section>
    </Dialog>
  );
}

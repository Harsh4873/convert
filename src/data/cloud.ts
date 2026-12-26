import { getRedirectResult, onAuthStateChanged, signInWithPopup, signInWithRedirect, signOut, type User } from 'firebase/auth';
import { collection, doc, onSnapshot, setDoc, type Unsubscribe } from 'firebase/firestore';
import { authPersistenceReady, convertFirestore, firebaseAuth, googleProvider } from './firebase';
import { OwnerVaultAccessError, resolveOwnerVault } from './owner-vault';
import { newer, readEnvelope, type Envelope, type EnvelopeMap } from './setups';

export interface SyncState {
  /** `off` means nobody is signed in and everything stays on this device. */
  status: 'off' | 'syncing' | 'synced' | 'offline' | 'problem';
  message?: string;
}

export interface CloudHost {
  getMap: () => EnvelopeMap;
  receive: (incoming: readonly Envelope[]) => void;
  reportSync: (state: SyncState) => void;
}

export interface Cloud {
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  send: (written: readonly Envelope[]) => void;
}

const codeOf = (error: unknown) => (typeof error === 'object' && error && 'code' in error ? String(error.code) : '');

function explain(error: unknown): string {
  const code = codeOf(error);
  if (error instanceof OwnerVaultAccessError) return error.message;
  if (/popup-closed-by-user|cancelled-popup-request|redirect-cancelled/.test(code)) return 'Sign-in was cancelled. Nothing changed.';
  if (code.includes('popup-blocked')) return 'Allow the Google sign-in window, then try again.';
  if (code.includes('permission-denied')) return 'Sync is only set up for the site owner’s account. Everything is still saved here.';
  if (code.includes('network') || code.includes('unavailable') || !navigator.onLine) return 'You’re offline. Try again when you’re connected.';
  return 'Sync didn’t finish. Everything is still saved here.';
}

/** Keeps saved setups on this device and the owner's copy in the cloud the same. Files are never part of it. */
export function connect(host: CloudHost): Cloud {
  let vaultId: string | null = null;
  let stopListening: Unsubscribe | null = null;
  let waiting = 0;
  let failure: string | null = null;
  /** The server has answered. Until then the records here may be behind, so nothing is sent. */
  let ready = false;

  function report() {
    if (failure) host.reportSync({ status: 'problem', message: failure });
    else if (!vaultId) host.reportSync({ status: 'off' });
    else if (!navigator.onLine) host.reportSync({ status: 'offline' });
    else host.reportSync({ status: waiting > 0 || !ready ? 'syncing' : 'synced' });
  }

  function stop() {
    stopListening?.();
    stopListening = null;
    ready = false;
    vaultId = null;
  }

  async function write(envelopes: readonly Envelope[]) {
    if (envelopes.length === 0 || !vaultId) return;
    const id = vaultId;
    waiting += 1;
    report();
    const results = await Promise.allSettled(envelopes.map((envelope) => setDoc(doc(convertFirestore, 'convert_users', id, 'presets', envelope.id), envelope)));
    const refused = results.flatMap((result, index) => (result.status === 'rejected' ? [{ error: result.reason as unknown, envelope: envelopes[index] }] : []));
    // The rules refuse a record that is older than the saved one. The listener brings the newer copy.
    if (refused.length > 0) await new Promise((resolve) => { setTimeout(resolve, 2000); });
    const lost = refused.find(({ envelope }) => host.getMap()[envelope.id] === envelope);
    failure = lost ? explain(lost.error) : null;
    waiting -= 1;
    report();
  }

  function listen(id: string) {
    vaultId = id;
    failure = null;
    report();
    stopListening = onSnapshot(
      collection(convertFirestore, 'convert_users', id, 'presets'),
      { includeMetadataChanges: true },
      (snapshot) => {
        const remote = new Map<string, Envelope>();
        for (const document of snapshot.docs) {
          const envelope = readEnvelope(document.data(), document.id);
          if (envelope) remote.set(envelope.id, envelope);
        }
        host.receive([...remote.values()]);
        if (!snapshot.metadata.fromCache && !ready) {
          ready = true;
          void write(Object.values(host.getMap()).filter((envelope) => {
            const theirs = remote.get(envelope.id);
            return !theirs || newer(theirs, envelope) !== theirs;
          }));
        }
        report();
      },
      (error) => {
        failure = explain(error);
        stop();
        report();
      },
    );
  }

  async function follow(user: User | null) {
    stop();
    if (!user) {
      report();
      return;
    }
    host.reportSync({ status: navigator.onLine ? 'syncing' : 'offline' });
    try {
      const membership = await resolveOwnerVault(convertFirestore, user);
      if (firebaseAuth.currentUser?.uid === user.uid) listen(membership.vaultId);
    } catch (error) {
      if (codeOf(error).includes('unavailable') || !navigator.onLine) {
        host.reportSync({ status: 'offline' });
        window.addEventListener('online', () => void follow(firebaseAuth.currentUser), { once: true });
        return;
      }
      failure = explain(error);
      report();
    }
  }

  void authPersistenceReady.then(() => getRedirectResult(firebaseAuth)).catch((error) => {
    failure = explain(error);
    report();
  });
  onAuthStateChanged(firebaseAuth, (user) => void follow(user));
  window.addEventListener('online', report);
  window.addEventListener('offline', report);

  return {
    async signIn() {
      failure = null;
      host.reportSync({ status: 'syncing' });
      try {
        await signInWithPopup(firebaseAuth, googleProvider);
      } catch (error) {
        if (/popup-blocked|operation-not-supported/.test(codeOf(error))) {
          await signInWithRedirect(firebaseAuth, googleProvider);
          return;
        }
        failure = explain(error);
        report();
      }
    },
    async signOut() {
      stop();
      failure = null;
      await signOut(firebaseAuth);
      report();
    },
    send(written) {
      if (ready) void write(written);
    },
  };
}

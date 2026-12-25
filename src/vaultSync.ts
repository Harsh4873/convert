import { useCallback, useEffect, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  onSnapshot,
  setDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { authPersistenceReady, convertFirestore, firebaseAuth, googleProvider } from './firebase';
import { OwnerVaultAccessError, resolveOwnerVault } from './owner-vault';

export type VaultSyncStatus = 'signed-out' | 'syncing' | 'synced' | 'offline' | 'action-needed';

export interface VaultRecordEnvelope<T = Record<string, unknown>> {
  schemaVersion: 1;
  id: string;
  updatedAtMs: number;
  clientId: string;
  deleted: boolean;
  data?: T;
}

export function getOrCreateClientId(storageKey: string): string {
  try {
    const existing = localStorage.getItem(storageKey);
    if (existing && /^[A-Za-z0-9_-]{8,128}$/.test(existing)) return existing;
    const generated = `cli_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
    localStorage.setItem(storageKey, generated);
    return generated;
  } catch {
    return `cli_mem_${Date.now().toString(36)}`;
  }
}

export function useConvertPresetSync(
  getLocalMap: () => Map<string, VaultRecordEnvelope<Record<string, unknown>>>,
  applyRemote: (incoming: VaultRecordEnvelope<Record<string, unknown>>[]) => void,
) {
  const [status, setStatus] = useState<VaultSyncStatus>('signed-out');
  const [user, setUser] = useState<User | null>(null);
  const [message, setMessage] = useState<string | undefined>(undefined);
  const vaultIdRef = useRef<string | undefined>(undefined);
  const getLocalRef = useRef(getLocalMap);
  const applyRemoteRef = useRef(applyRemote);
  getLocalRef.current = getLocalMap;
  applyRemoteRef.current = applyRemote;

  const pushPreset = useCallback(async (record: VaultRecordEnvelope<Record<string, unknown>>) => {
    const vid = vaultIdRef.current;
    if (!vid) return;
    try {
      const payload = record.deleted
        ? { schemaVersion: 1, id: record.id, updatedAtMs: Math.round(record.updatedAtMs), clientId: record.clientId, deleted: true }
        : { schemaVersion: 1, id: record.id, updatedAtMs: Math.round(record.updatedAtMs), clientId: record.clientId, deleted: false, data: record.data ?? {} };
      await setDoc(doc(convertFirestore, 'convert_users', vid, 'presets', record.id), payload);
      setStatus('synced');
      setMessage(undefined);
    } catch (err) {
      setStatus(navigator.onLine ? 'action-needed' : 'offline');
      setMessage(err instanceof Error ? err.message : 'Sync write failed.');
    }
  }, []);

  useEffect(() => {
    let active = true;
    let unsubCol: Unsubscribe | null = null;
    const unsubAuth = onAuthStateChanged(firebaseAuth, async (nextUser) => {
      unsubCol?.();
      unsubCol = null;
      vaultIdRef.current = undefined;
      if (!active) return;
      setUser(nextUser);
      if (!nextUser) {
        setStatus('signed-out');
        setMessage(undefined);
        return;
      }
      setStatus('syncing');
      try {
        await authPersistenceReady;
        const membership = await resolveOwnerVault(convertFirestore, nextUser);
        if (!active) return;
        vaultIdRef.current = membership.vaultId;
        let seeded = false;
        unsubCol = onSnapshot(
          collection(convertFirestore, 'convert_users', membership.vaultId, 'presets'),
          (snap) => {
            if (!active) return;
            const localMap = getLocalRef.current();
            const remoteIds = new Set<string>();
            const toApply: VaultRecordEnvelope<Record<string, unknown>>[] = [];
            const toPush: VaultRecordEnvelope<Record<string, unknown>>[] = [];
            for (const docSnap of snap.docs) {
              const raw = docSnap.data() as Record<string, unknown>;
              if (raw.schemaVersion !== 1 || typeof raw.id !== 'string' || typeof raw.updatedAtMs !== 'number' || typeof raw.clientId !== 'string' || typeof raw.deleted !== 'boolean') continue;
              const remote: VaultRecordEnvelope<Record<string, unknown>> = {
                schemaVersion: 1,
                id: raw.id,
                updatedAtMs: raw.updatedAtMs,
                clientId: raw.clientId,
                deleted: raw.deleted,
                data: raw.deleted ? undefined : (raw.data as Record<string, unknown> | undefined),
              };
              remoteIds.add(remote.id);
              const local = localMap.get(remote.id);
              if (!local || remote.updatedAtMs > local.updatedAtMs || (remote.updatedAtMs === local.updatedAtMs && remote.clientId > local.clientId)) {
                toApply.push(remote);
              } else if (local.updatedAtMs > remote.updatedAtMs) {
                toPush.push(local);
              }
            }
            if (!seeded) {
              seeded = true;
              for (const [id, local] of localMap.entries()) {
                if (!remoteIds.has(id)) toPush.push(local);
              }
            }
            if (toApply.length > 0) applyRemoteRef.current(toApply);
            for (const item of toPush) void pushPreset(item);
            setStatus(navigator.onLine ? 'synced' : 'offline');
            setMessage(undefined);
          },
          (err) => {
            if (!active) return;
            setStatus(navigator.onLine ? 'action-needed' : 'offline');
            setMessage(err.message);
          },
        );
      } catch (err) {
        if (!active) return;
        setStatus('action-needed');
        setMessage(err instanceof OwnerVaultAccessError ? err.message : err instanceof Error ? err.message : 'Sign-in failed.');
      }
    });
    return () => {
      active = false;
      unsubCol?.();
      unsubAuth();
    };
  }, [pushPreset]);

  const signIn = useCallback(async () => {
    setStatus('syncing');
    try {
      await authPersistenceReady;
      await signInWithPopup(firebaseAuth, googleProvider);
    } catch (err) {
      setStatus('action-needed');
      setMessage(err instanceof Error ? err.message : 'Sign-in cancelled.');
    }
  }, []);

  const signOut = useCallback(async () => {
    await firebaseSignOut(firebaseAuth);
    vaultIdRef.current = undefined;
    setStatus('signed-out');
    setMessage(undefined);
  }, []);

  return { status, user, message, signIn, signOut, pushPreset };
}

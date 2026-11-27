// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  getPersistentStorageStatus,
  requestPersistentStorage,
  type PersistableStorage,
} from '../../src/core/services/storagePersistence';

// Spec: docs/tasks/TASK-data-loss-guard.md (AC-05..AC-07, TC-06..TC-12)

function makeStorage(persisted: boolean, persistResult = false) {
  const persistedFn = vi.fn<() => Promise<boolean>>().mockResolvedValue(persisted);
  const persistFn = vi.fn<() => Promise<boolean>>().mockResolvedValue(persistResult);
  const storage: PersistableStorage = { persisted: persistedFn, persist: persistFn };
  return { storage, persistedFn, persistFn };
}

let originalStorage: PropertyDescriptor | undefined;
let storageStubbed = false;

function stubNavigatorStorage(value: unknown): void {
  if (!storageStubbed) {
    originalStorage = Object.getOwnPropertyDescriptor(navigator, 'storage');
    storageStubbed = true;
  }
  Object.defineProperty(navigator, 'storage', { value, configurable: true });
}

afterEach(() => {
  if (storageStubbed) {
    if (originalStorage) {
      Object.defineProperty(navigator, 'storage', originalStorage);
    } else {
      delete (navigator as unknown as Record<string, unknown>).storage;
    }
  }
  originalStorage = undefined;
  storageStubbed = false;
});

describe('storagePersistence: requestPersistentStorage', () => {
  it('TC-06: returns persisted without calling persist() when already persisted', async () => {
    const { storage, persistedFn, persistFn } = makeStorage(true, true);

    await expect(requestPersistentStorage(storage)).resolves.toBe('persisted');
    expect(persistedFn).toHaveBeenCalledTimes(1);
    expect(persistFn).not.toHaveBeenCalled();
  });

  it('TC-07: calls persist() when not yet persisted and returns persisted when granted', async () => {
    const { storage, persistedFn, persistFn } = makeStorage(false, true);

    await expect(requestPersistentStorage(storage)).resolves.toBe('persisted');
    expect(persistedFn).toHaveBeenCalledTimes(1);
    expect(persistFn).toHaveBeenCalledTimes(1);
  });

  it('TC-07: checks persisted() before calling persist()', async () => {
    const calls: string[] = [];
    const storage: PersistableStorage = {
      persisted: vi.fn(async () => {
        calls.push('persisted');
        return false;
      }),
      persist: vi.fn(async () => {
        calls.push('persist');
        return true;
      }),
    };

    await requestPersistentStorage(storage);
    expect(calls).toEqual(['persisted', 'persist']);
  });

  it('TC-08: returns denied when persist() resolves false', async () => {
    const { storage, persistFn } = makeStorage(false, false);

    await expect(requestPersistentStorage(storage)).resolves.toBe('denied');
    expect(persistFn).toHaveBeenCalledTimes(1);
  });

  it('TC-09: returns unsupported when navigator.storage is undefined', async () => {
    stubNavigatorStorage(undefined);

    await expect(requestPersistentStorage()).resolves.toBe('unsupported');
  });

  it('TC-09: returns unsupported when persist or persisted is missing', async () => {
    const onlyPersisted: PersistableStorage = { persisted: vi.fn().mockResolvedValue(false) };
    const onlyPersist: PersistableStorage = { persist: vi.fn().mockResolvedValue(true) };
    const empty: PersistableStorage = {};

    await expect(requestPersistentStorage(onlyPersisted)).resolves.toBe('unsupported');
    await expect(requestPersistentStorage(onlyPersist)).resolves.toBe('unsupported');
    await expect(requestPersistentStorage(empty)).resolves.toBe('unsupported');
    expect(onlyPersist.persist).not.toHaveBeenCalled();
  });

  it('TC-10: returns unsupported without throwing when persist() rejects', async () => {
    const storage: PersistableStorage = {
      persisted: vi.fn().mockResolvedValue(false),
      persist: vi.fn().mockRejectedValue(new Error('persist failed')),
    };

    await expect(requestPersistentStorage(storage)).resolves.toBe('unsupported');
  });

  it('TC-10: returns unsupported without throwing when persisted() rejects', async () => {
    const storage: PersistableStorage = {
      persisted: vi.fn().mockRejectedValue(new Error('persisted failed')),
      persist: vi.fn().mockResolvedValue(true),
    };

    await expect(requestPersistentStorage(storage)).resolves.toBe('unsupported');
  });
});

describe('storagePersistence: getPersistentStorageStatus', () => {
  it('TC-11: returns persisted when persisted() is true and never calls persist()', async () => {
    const { storage, persistFn } = makeStorage(true, true);

    await expect(getPersistentStorageStatus(storage)).resolves.toBe('persisted');
    expect(persistFn).not.toHaveBeenCalled();
  });

  it('TC-11: returns denied when persisted() is false and never calls persist()', async () => {
    const { storage, persistedFn, persistFn } = makeStorage(false, true);

    await expect(getPersistentStorageStatus(storage)).resolves.toBe('denied');
    expect(persistedFn).toHaveBeenCalledTimes(1);
    expect(persistFn).not.toHaveBeenCalled();
  });

  it('TC-11: returns unsupported when persisted() is missing', async () => {
    const storage: PersistableStorage = { persist: vi.fn().mockResolvedValue(true) };

    await expect(getPersistentStorageStatus(storage)).resolves.toBe('unsupported');
    expect(storage.persist).not.toHaveBeenCalled();
  });

  it('TC-11: returns unsupported when navigator.storage is undefined', async () => {
    stubNavigatorStorage(undefined);

    await expect(getPersistentStorageStatus()).resolves.toBe('unsupported');
  });

  it('TC-11: returns unsupported without throwing when persisted() rejects', async () => {
    const storage: PersistableStorage = {
      persisted: vi.fn().mockRejectedValue(new Error('boom')),
      persist: vi.fn().mockResolvedValue(true),
    };

    await expect(getPersistentStorageStatus(storage)).resolves.toBe('unsupported');
    expect(storage.persist).not.toHaveBeenCalled();
  });
});

describe('storagePersistence: default navigator.storage', () => {
  it('TC-12: requestPersistentStorage() without arguments uses the stubbed navigator.storage', async () => {
    const { storage, persistedFn, persistFn } = makeStorage(false, true);
    stubNavigatorStorage(storage);

    await expect(requestPersistentStorage()).resolves.toBe('persisted');
    expect(persistedFn).toHaveBeenCalledTimes(1);
    expect(persistFn).toHaveBeenCalledTimes(1);
  });

  it('TC-12: getPersistentStorageStatus() without arguments uses the stubbed navigator.storage', async () => {
    const { storage, persistedFn, persistFn } = makeStorage(false, true);
    stubNavigatorStorage(storage);

    await expect(getPersistentStorageStatus()).resolves.toBe('denied');
    expect(persistedFn).toHaveBeenCalledTimes(1);
    expect(persistFn).not.toHaveBeenCalled();
  });

  it('TC-12: reads navigator.storage at call time, not at import time', async () => {
    stubNavigatorStorage(undefined);
    await expect(getPersistentStorageStatus()).resolves.toBe('unsupported');

    const { storage } = makeStorage(true);
    stubNavigatorStorage(storage);
    await expect(getPersistentStorageStatus()).resolves.toBe('persisted');
  });
});

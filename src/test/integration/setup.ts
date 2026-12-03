import { beforeEach, afterEach } from 'vitest';
import {
  IDBCursor,
  IDBCursorWithValue,
  IDBDatabase,
  IDBFactory,
  IDBIndex,
  IDBKeyRange,
  IDBObjectStore,
  IDBOpenDBRequest,
  IDBRequest,
  IDBTransaction,
  IDBVersionChangeEvent,
} from 'fake-indexeddb';
import { resetBackupDbForTesting } from '../../utils/fitnessBackupDb';

function installIndexedDBGlobals(factory: IDBFactory): void {
  const bindings: Record<string, unknown> = {
    indexedDB: factory,
    IDBCursor,
    IDBCursorWithValue,
    IDBDatabase,
    IDBFactory,
    IDBIndex,
    IDBKeyRange,
    IDBObjectStore,
    IDBOpenDBRequest,
    IDBRequest,
    IDBTransaction,
    IDBVersionChangeEvent,
  };

  for (const [key, value] of Object.entries(bindings)) {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });
    if (typeof window !== 'undefined') {
      Object.defineProperty(window, key, {
        configurable: true,
        writable: true,
        value,
      });
    }
  }
}

if (typeof window !== 'undefined') {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
}

installIndexedDBGlobals(new IDBFactory());

beforeEach(() => {
  resetBackupDbForTesting();
  installIndexedDBGlobals(new IDBFactory());
  if (typeof window !== 'undefined') {
    window.localStorage.clear();
    window.sessionStorage.clear();
  }
});

afterEach(() => {
  resetBackupDbForTesting();
  installIndexedDBGlobals(new IDBFactory());
  if (typeof window !== 'undefined') {
    window.localStorage.clear();
    window.sessionStorage.clear();
  }
});

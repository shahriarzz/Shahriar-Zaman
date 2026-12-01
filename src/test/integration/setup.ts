import { beforeEach, afterEach } from 'vitest';
import { resetBackupDbForTesting } from '../../utils/fitnessBackupDb';

interface StoreEntry {
  keyPath: string | string[] | null;
  autoIncrement: boolean;
  seq: number;
  data: Map<string, any>;
}

interface DbEntry {
  version: number;
  stores: Map<string, StoreEntry>;
}

class FakeIDBEventTarget {
  private _listeners = new Map<string, Set<{ fn: (ev: any) => void; once?: boolean }>>();

  addEventListener(type: string, listener: ((ev: any) => void) | null, options?: boolean | { once?: boolean }) {
    if (!listener || typeof listener !== 'function') return;
    let set = this._listeners.get(type);
    if (!set) {
      set = new Set();
      this._listeners.set(type, set);
    }
    const once = typeof options === 'object' ? Boolean(options?.once) : false;
    for (const entry of set) {
      if (entry.fn === listener) return;
    }
    set.add({ fn: listener, once });
  }

  removeEventListener(type: string, listener: ((ev: any) => void) | null) {
    if (!listener) return;
    const set = this._listeners.get(type);
    if (!set) return;
    for (const entry of set) {
      if (entry.fn === listener) {
        set.delete(entry);
        break;
      }
    }
  }

  dispatchEvent(ev: { type: string; [key: string]: any }): boolean {
    const event = { ...ev, target: ev.target ?? this, currentTarget: this };
    const inlineHandler = (this as any)[`on${ev.type}`];
    if (typeof inlineHandler === 'function') {
      inlineHandler.call(this, event);
    }
    const set = this._listeners.get(ev.type);
    if (set) {
      for (const entry of Array.from(set)) {
        if (entry.once) set.delete(entry);
        entry.fn.call(this, event);
      }
    }
    return true;
  }
}

class FakeIDBRequest extends FakeIDBEventTarget {
  onsuccess: ((ev: any) => void) | null = null;
  onerror: ((ev: any) => void) | null = null;
  result: any = undefined;
  error: any = null;
  readyState: 'pending' | 'done' = 'pending';
}

class FakeIDBOpenDBRequest extends FakeIDBRequest {
  onblocked: ((ev: any) => void) | null = null;
  onupgradeneeded: ((ev: any) => void) | null = null;
  transaction: any = null;
}

function createInMemoryIndexedDB() {
  const databases = new Map<string, DbEntry>();

  const extractKey = (store: StoreEntry, item: any, explicitKey?: any): string => {
    if (explicitKey !== undefined) return String(explicitKey);
    if (typeof store.keyPath === 'string' && item && typeof item === 'object') {
      const val = item[store.keyPath];
      if (val !== undefined) return String(val);
    }
    if (Array.isArray(store.keyPath) && item && typeof item === 'object') {
      return JSON.stringify(store.keyPath.map((k) => item[k]));
    }
    store.seq += 1;
    return String(store.seq);
  };

  const makeStoreNamesList = (namesIter: () => Iterable<string>) => {
    const arr = () => Array.from(namesIter());
    return {
      contains: (name: string) => arr().includes(name),
      get length() {
        return arr().length;
      },
      item: (index: number) => arr()[index] ?? null,
      [Symbol.iterator]: () => arr()[Symbol.iterator](),
    };
  };

  const createDbConnection = (dbEntry: DbEntry) => {
    const dbEvents = new FakeIDBEventTarget();
    const dbObj: any = {
      get name() {
        return '';
      },
      get version() {
        return dbEntry.version;
      },
      objectStoreNames: makeStoreNamesList(() => dbEntry.stores.keys()),
      createObjectStore: (
        name: string,
        options?: { keyPath?: string | string[] | null; autoIncrement?: boolean }
      ) => {
        if (!dbEntry.stores.has(name)) {
          dbEntry.stores.set(name, {
            keyPath: options?.keyPath ?? null,
            autoIncrement: Boolean(options?.autoIncrement),
            seq: 0,
            data: new Map(),
          });
        }
        return {
          createIndex: () => ({}),
          name,
          keyPath: options?.keyPath ?? null,
        };
      },
      deleteObjectStore: (name: string) => {
        dbEntry.stores.delete(name);
      },
      close: () => {},
      onversionchange: null,
      onclose: null,
      addEventListener: dbEvents.addEventListener.bind(dbEvents),
      removeEventListener: dbEvents.removeEventListener.bind(dbEvents),
      dispatchEvent: (ev: any) => {
        const inline = dbObj[`on${ev.type}`];
        if (typeof inline === 'function') inline.call(dbObj, ev);
        return dbEvents.dispatchEvent({ ...ev, target: ev.target ?? dbObj });
      },
      transaction: (storeNames: string | string[]) => {
        const names = Array.isArray(storeNames) ? storeNames : [storeNames];
        const stagedSnapshots = new Map<string, Map<string, any>>();
        for (const n of names) {
          const store = dbEntry.stores.get(n);
          stagedSnapshots.set(n, new Map(store ? store.data : []));
        }

        let pendingRequests = 0;
        let finalized = false;

        const txEvents = new FakeIDBEventTarget();

        const tx: any = {
          oncomplete: null,
          onerror: null,
          onabort: null,
          error: null,
          addEventListener: txEvents.addEventListener.bind(txEvents),
          removeEventListener: txEvents.removeEventListener.bind(txEvents),
          dispatchEvent: (ev: any) => {
            const inline = tx[`on${ev.type}`];
            if (typeof inline === 'function') inline.call(tx, ev);
            return txEvents.dispatchEvent({ ...ev, target: ev.target ?? tx });
          },
          abort: () => {
            finalized = true;
            tx.dispatchEvent({ type: 'abort', target: tx });
          },
          objectStore: (storeName: string) => {
            const storeMeta = dbEntry.stores.get(storeName) ?? {
              keyPath: null,
              autoIncrement: false,
              seq: 0,
              data: new Map(),
            };
            if (!stagedSnapshots.has(storeName)) {
              stagedSnapshots.set(storeName, new Map(storeMeta.data));
            }
            const staged = stagedSnapshots.get(storeName)!;

            const enqueue = (fn: (req: any) => void) => {
              pendingRequests++;
              const req: any = new FakeIDBRequest();
              queueMicrotask(() => {
                try {
                  fn(req);
                  req.readyState = 'done';
                  req.dispatchEvent({ type: 'success', target: req });
                } catch (err) {
                  req.error = err;
                  req.readyState = 'done';
                  req.dispatchEvent({ type: 'error', target: req });
                } finally {
                  pendingRequests--;
                  finalizeIfDone();
                }
              });
              return req;
            };

            return {
              put: (item: any, key?: any) =>
                enqueue((req) => {
                  const k = extractKey(storeMeta, item, key);
                  staged.set(k, structuredClone(item));
                  req.result = k;
                }),
              add: (item: any, key?: any) =>
                enqueue((req) => {
                  const k = extractKey(storeMeta, item, key);
                  if (staged.has(k)) {
                    throw new Error(`Key ${k} already exists in ${storeName}`);
                  }
                  staged.set(k, structuredClone(item));
                  req.result = k;
                }),
              get: (key: any) =>
                enqueue((req) => {
                  const val = staged.get(String(key));
                  req.result = val !== undefined ? structuredClone(val) : undefined;
                }),
              getAll: () =>
                enqueue((req) => {
                  req.result = Array.from(staged.values()).map((v) => structuredClone(v));
                }),
              getAllKeys: () =>
                enqueue((req) => {
                  req.result = Array.from(staged.keys());
                }),
              count: () =>
                enqueue((req) => {
                  req.result = staged.size;
                }),
              delete: (key: any) =>
                enqueue(() => {
                  staged.delete(String(key));
                }),
              clear: () =>
                enqueue(() => {
                  staged.clear();
                }),
              openCursor: () =>
                enqueue((req) => {
                  const entries = Array.from(staged.entries());
                  let idx = 0;
                  const makeCursor = (): any => {
                    if (idx >= entries.length) return null;
                    const [k, v] = entries[idx];
                    return {
                      key: k,
                      value: structuredClone(v),
                      continue: () => {
                        idx++;
                        queueMicrotask(() => {
                          req.result = makeCursor();
                          req.dispatchEvent({ type: 'success', target: req });
                        });
                      },
                    };
                  };
                  req.result = makeCursor();
                }),
            };
          },
        };

        const finalizeIfDone = () => {
          queueMicrotask(() => {
            if (pendingRequests > 0 || finalized) return;
            finalized = true;
            stagedSnapshots.forEach((stagedMap, name) => {
              const store = dbEntry.stores.get(name);
              if (store) {
                store.data.clear();
                stagedMap.forEach((val, key) => store.data.set(key, val));
              }
            });
            tx.dispatchEvent({ type: 'complete', target: tx });
          });
        };

        queueMicrotask(() => {
          finalizeIfDone();
        });
        return tx;
      },
    };
    return dbObj;
  };

  const factory = {
    open: (name: string, version?: number) => {
      const requestedVersion = version ?? 1;
      const existing = databases.get(name);
      const previousVersion = existing ? existing.version : 0;
      const needsUpgrade = !existing || requestedVersion > existing.version;
      const dbEntry: DbEntry = existing ?? { version: requestedVersion, stores: new Map() };
      if (!existing) {
        databases.set(name, dbEntry);
      } else if (requestedVersion > existing.version) {
        existing.version = requestedVersion;
      }

      const dbObj = createDbConnection(dbEntry);
      const openReq: any = new FakeIDBOpenDBRequest();
      openReq.result = dbObj;
      queueMicrotask(() => {
        if (needsUpgrade) {
          openReq.dispatchEvent({
            type: 'upgradeneeded',
            target: openReq,
            oldVersion: previousVersion,
            newVersion: requestedVersion,
          });
        }
        openReq.readyState = 'done';
        openReq.dispatchEvent({ type: 'success', target: openReq });
      });
      return openReq;
    },
    deleteDatabase: (name: string) => {
      const delReq: any = new FakeIDBOpenDBRequest();
      queueMicrotask(() => {
        databases.delete(name);
        delReq.readyState = 'done';
        delReq.dispatchEvent({ type: 'success', target: delReq });
      });
      return delReq;
    },
  };

  return {
    factory,
    resetStores: () => {
      databases.clear();
    },
  };
}

const idbHarness = createInMemoryIndexedDB();

if (typeof window !== 'undefined') {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  if (typeof (globalThis as any).IDBRequest === 'undefined') {
    (globalThis as any).IDBRequest = FakeIDBRequest;
    (window as any).IDBRequest = FakeIDBRequest;
  }
  if (typeof (globalThis as any).IDBOpenDBRequest === 'undefined') {
    (globalThis as any).IDBOpenDBRequest = FakeIDBOpenDBRequest;
    (window as any).IDBOpenDBRequest = FakeIDBOpenDBRequest;
  }
  Object.defineProperty(window, 'indexedDB', {
    configurable: true,
    writable: true,
    value: idbHarness.factory,
  });
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    writable: true,
    value: idbHarness.factory,
  });
}

beforeEach(() => {
  idbHarness.resetStores();
  resetBackupDbForTesting();
  if (typeof window !== 'undefined') {
    window.localStorage.clear();
    window.sessionStorage.clear();
  }
});

afterEach(() => {
  resetBackupDbForTesting();
  idbHarness.resetStores();
});

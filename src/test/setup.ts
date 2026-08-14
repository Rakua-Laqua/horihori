import { indexedDB, IDBKeyRange } from "fake-indexeddb";

const globalWithIdb = globalThis as unknown as {
  indexedDB: typeof indexedDB;
  IDBKeyRange: typeof IDBKeyRange;
};

globalWithIdb.indexedDB = indexedDB;
globalWithIdb.IDBKeyRange = IDBKeyRange;

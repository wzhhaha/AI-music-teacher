import { DatabaseSync } from 'node:sqlite'
import { makeDb } from '../src/host/db'

export function openDb(file: string) {
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=3000;')
  return makeDb(db as never)
}

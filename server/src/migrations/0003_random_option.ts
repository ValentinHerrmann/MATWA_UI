// IMMUTABLE once released. Never edit this file; add a new migration instead.
// Its sha256 is pinned in migrations.lock.json and recorded in every database it was applied to.
import type { MigrationDb } from './types';

export const id = 3;
export const name = 'random_option';

/** Whether students may ask for a random option instead of ranking. Off for every existing survey. */
export function up(db: MigrationDb): void {
  db.exec('ALTER TABLE surveys ADD COLUMN random_enabled INTEGER NOT NULL DEFAULT 0 CHECK (random_enabled IN (0, 1))');
}

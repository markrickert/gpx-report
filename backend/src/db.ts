import pg from "pg";

const { Pool } = pg;

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

export async function migrateDatabase() {
  // Check the catalog first so routine restarts do not lock an upgraded table.
  // IF NOT EXISTS also covers simultaneous starts that both see the old schema.
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_attribute
        WHERE attrelid = 'activity_routes'::regclass
          AND attname = 'lift_analysis'
          AND NOT attisdropped
      ) THEN
        ALTER TABLE activity_routes ADD COLUMN IF NOT EXISTS lift_analysis JSONB;
      END IF;
    END
    $$;
  `);
}

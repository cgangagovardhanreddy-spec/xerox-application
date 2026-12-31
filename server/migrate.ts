import { closeDatabase, initDatabase } from './databases';

async function main(): Promise<void> {
  await initDatabase();
  console.log('PostgreSQL migration applied successfully (schema: quickcopy).');
}

main()
  .catch((err) => {
    console.error('Migration failed:', err);
    process.exitCode = 1;
  })
  .finally(() => {
    void closeDatabase();
  });

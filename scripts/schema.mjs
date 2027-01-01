/** Emit a readable SQL file from the exact migrations used by the Windows application. */
import { mkdir, writeFile } from 'node:fs/promises'
import { MIGRATIONS } from '../src/main/db/migrations.ts'

const sql = MIGRATIONS.map(({ version, description, sql }) =>
  `-- Version ${version}: ${description}\nBEGIN;\n${sql.replace(/^ {6}/gm, '').trim()}\nPRAGMA user_version = ${version};\nCOMMIT;\n`
).join('\n')
await mkdir('docs', { recursive: true })
await writeFile('docs/schema.sql', `-- Kuro: generated from src/main/db/migrations.ts. For an empty database only.\nPRAGMA foreign_keys = ON;\n\n${sql}`)

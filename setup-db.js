// =====================================
// setup-db.js - Configuración inicial
// =====================================
import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();
const { Pool } = pg;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL
});

async function setupDatabase() {
  const client = await pool.connect();
  
  try {
    console.log('📦 Creando extensión pgvector...');
    await client.query('CREATE EXTENSION IF NOT EXISTS vector');
    
    console.log('📋 Creando tabla de documentos...');
    await client.query(`
      CREATE TABLE IF NOT EXISTS documents (
        id SERIAL PRIMARY KEY,
        content TEXT NOT NULL,
        metadata JSONB,
        embedding vector(1536),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    
    console.log('🔍 Creando índice para búsqueda vectorial...');
    await client.query(`
      CREATE INDEX IF NOT EXISTS documents_embedding_idx 
      ON documents 
      USING ivfflat (embedding vector_cosine_ops)
      WITH (lists = 100)
    `);
    
    console.log('✅ Base de datos configurada correctamente');
  } catch (error) {
    console.error('❌ Error configurando base de datos:', error);
  } finally {
    client.release();
    await pool.end();
  }
}

setupDatabase();

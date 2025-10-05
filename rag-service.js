// =====================================
// rag-service.js - Servicio RAG mejorado
// =====================================
import pg from 'pg';
import { AIProviderFactory } from './ai-providers.js';
import { FileParser } from './file-parser.js';
import dotenv from 'dotenv';

dotenv.config();
const { Pool } = pg;

export class RAGService {
  constructor(providerName = process.env.AI_PROVIDER || 'openai') {
    this.pool = new Pool({
      connectionString: process.env.DATABASE_URL
    });
    
    this.aiProvider = AIProviderFactory.createProvider(providerName);
    console.log(`🤖 Usando proveedor: ${this.aiProvider.name}`);
  }

  async generateEmbedding(text) {
    try {
      return await this.aiProvider.generateEmbedding(text);
    } catch (error) {
      console.error('Error generando embedding:', error);
      throw error;
    }
  }

  chunkText(text, chunkSize = 500, overlap = 50) {
    const chunks = [];
    const words = text.split(' ');
    
    for (let i = 0; i < words.length; i += chunkSize - overlap) {
      const chunk = words.slice(i, i + chunkSize).join(' ');
      if (chunk.trim()) {
        chunks.push(chunk);
      }
    }
    
    return chunks;
  }

  async ingestDocument(content, metadata = {}) {
    const client = await this.pool.connect();
    
    try {
      const chunks = this.chunkText(content);
      console.log(`📄 Procesando ${chunks.length} chunks...`);
      
      const insertedIds = [];
      
      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        console.log(`  Procesando chunk ${i + 1}/${chunks.length}...`);
        
        const embedding = await this.generateEmbedding(chunk);
        
        const result = await client.query(
          `INSERT INTO documents (content, metadata, embedding) 
           VALUES ($1, $2, $3)
           RETURNING id`,
          [chunk, JSON.stringify({ ...metadata, chunk_index: i }), JSON.stringify(embedding)]
        );
        
        insertedIds.push(result.rows[0].id);
      }
      
      console.log('✅ Documento ingresado correctamente');
      return insertedIds;
    } catch (error) {
      console.error('❌ Error ingresando documento:', error);
      throw error;
    } finally {
      client.release();
    }
  }

  async ingestFile(filePath, mimeType, metadata = {}) {
    try {
      console.log(`📂 Parseando archivo: ${filePath}`);
      const content = await FileParser.parseFile(filePath, mimeType);
      
      return await this.ingestDocument(content, {
        ...metadata,
        source_file: filePath,
        file_type: mimeType
      });
    } catch (error) {
      console.error('❌ Error procesando archivo:', error);
      throw error;
    }
  }

  async searchSimilarDocuments(query, limit = 5) {
    const client = await this.pool.connect();
    
    try {
      const queryEmbedding = await this.generateEmbedding(query);
      
      const result = await client.query(
        `SELECT 
          id,
          content,
          metadata,
          1 - (embedding <=> $1::vector) as similarity
         FROM documents
         ORDER BY embedding <=> $1::vector
         LIMIT $2`,
        [JSON.stringify(queryEmbedding), limit]
      );
      
      return result.rows;
    } catch (error) {
      console.error('Error buscando documentos:', error);
      throw error;
    } finally {
      client.release();
    }
  }

  async query(question, contextLimit = 3) {
    try {
      console.log('🔍 Buscando contexto relevante...');
      const relevantDocs = await this.searchSimilarDocuments(question, contextLimit);
      
      if (relevantDocs.length === 0) {
        return {
          answer: "No encontré información relevante en la base de conocimiento.",
          sources: [],
          provider: this.aiProvider.name
        };
      }
      
      const context = relevantDocs
        .map((doc, i) => `[${i + 1}] ${doc.content}`)
        .join('\n\n');
      
      console.log(`🤖 Generando respuesta con ${this.aiProvider.name}...`);
      
      const systemPrompt = `Eres un asistente útil. Responde la pregunta del usuario basándote ÚNICAMENTE en el contexto proporcionado. Si la información no está en el contexto, di que no lo sabes.`;
      const userPrompt = `Contexto:\n${context}\n\nPregunta: ${question}`;
      
      const answer = await this.aiProvider.generateResponse(systemPrompt, userPrompt);
      
      return {
        answer,
        sources: relevantDocs.map(doc => ({
          content: doc.content.substring(0, 200) + '...',
          similarity: doc.similarity,
          metadata: doc.metadata
        })),
        provider: this.aiProvider.name
      };
    } catch (error) {
      console.error('Error en query RAG:', error);
      throw error;
    }
  }

  async listDocuments() {
    const client = await this.pool.connect();
    try {
      const result = await client.query(
        `SELECT id, metadata, created_at, 
         LEFT(content, 100) as preview
         FROM documents 
         ORDER BY created_at DESC`
      );
      return result.rows;
    } catch (error) {
      console.error('Error listando documentos:', error);
      throw error;
    } finally {
      client.release();
    }
  }

  async close() {
    await this.pool.end();
  }
}

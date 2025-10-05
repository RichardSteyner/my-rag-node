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

  chunkText(text, chunkSize = 200, overlap = 30) {
    const chunks = [];
    
    // Dividir por líneas primero para no romper contextos importantes
    const lines = text.split('\n');
    let currentChunk = [];
    let wordCount = 0;
    
    for (const line of lines) {
      const lineWords = line.trim().split(' ').filter(w => w.length > 0);
      
      // Si agregar esta línea excede el límite, guardar el chunk actual
      if (wordCount + lineWords.length > chunkSize && currentChunk.length > 0) {
        chunks.push(currentChunk.join('\n'));
        
        // Mantener overlap tomando las últimas líneas
        const overlapLines = currentChunk.slice(-Math.ceil(overlap / 10));
        currentChunk = overlapLines;
        wordCount = overlapLines.join(' ').split(' ').length;
      }
      
      currentChunk.push(line);
      wordCount += lineWords.length;
    }
    
    // Agregar el último chunk
    if (currentChunk.length > 0) {
      chunks.push(currentChunk.join('\n'));
    }
    
    return chunks.filter(chunk => chunk.trim().length > 0);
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
        
        // Convertir embedding a formato PostgreSQL: '[1,2,3,...]'
        const vectorString = `[${embedding.join(',')}]`;
        
        const result = await client.query(
          `INSERT INTO documents (content, metadata, embedding) 
           VALUES ($1, $2, $3::vector)
           RETURNING id`,
          [chunk, JSON.stringify({ ...metadata, chunk_index: i }), vectorString]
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

  async searchSimilarDocuments(query, limit = 5, minSimilarity = 0.3) {
    const client = await this.pool.connect();
    
    try {
      console.log(`🔍 Generando embedding para query: "${query.substring(0, 50)}..."`);
      const queryEmbedding = await this.generateEmbedding(query);
      console.log(`  📊 Embedding query: ${queryEmbedding.length} dimensiones`);
      
      // Verificar si hay documentos en la base de datos
      const countResult = await client.query('SELECT COUNT(*) FROM documents');
      console.log(`  📚 Documentos en BD: ${countResult.rows[0].count}`);
      
      if (countResult.rows[0].count === '0') {
        console.log('  ⚠️ No hay documentos en la base de datos');
        return [];
      }
      
      // Convertir el array a string en formato PostgreSQL: '[1,2,3,...]'
      const vectorString = `[${queryEmbedding.join(',')}]`;
      
      console.log(`  🔎 Buscando ${limit} documentos más similares (similitud mínima: ${minSimilarity})...`);
      
      // 🔹 BÚSQUEDA SEMÁNTICA (por vectores)
      const vectorResult = await client.query(
        `SELECT 
          id,
          content,
          metadata,
          1 - (embedding <=> $1::vector) as similarity,
          'vector' as search_type
         FROM documents
         WHERE embedding IS NOT NULL
         ORDER BY similarity DESC
         LIMIT $2`,
        [vectorString, limit]
      );
	  console.log('****', vectorResult.rows.length);
      
      // 🔹 BÚSQUEDA DE TEXTO (keywords) - útil para nombres propios
      const textResult = await client.query(
        `SELECT 
          id,
          content,
          metadata,
          0.8 as similarity,
          'text' as search_type
         FROM documents
         WHERE content ILIKE $1
         LIMIT $2`,
        [`%${query}%`, Math.ceil(limit / 2)]
      );
      
      // 🔹 COMBINAR Y DEDUPLICAR resultados
      const combinedMap = new Map();
      
      [...vectorResult.rows, ...textResult.rows].forEach(row => {
        if (!combinedMap.has(row.id)) {
          combinedMap.set(row.id, row);
        } else {
          // Si ya existe, mantener el de mayor similitud
          const existing = combinedMap.get(row.id);
          if (row.similarity > existing.similarity) {
            combinedMap.set(row.id, row);
          }
        }
      });
      
      const combined = Array.from(combinedMap.values())
        .sort((a, b) => b.similarity - a.similarity)
        .slice(0, limit);
      
      console.log(`  ✅ Encontrados ${combined.length} documentos (${vectorResult.rows.length} por vector, ${textResult.rows.length} por texto)`);
      
      if (combined.length > 0) {
        combined.forEach((row, idx) => {
          console.log(`  [${idx + 1}] ${row.search_type.toUpperCase()} - Similitud: ${(row.similarity * 100).toFixed(2)}% - Preview: "${row.content.substring(0, 80)}..."`);
        });
      }
      
      // Filtrar por similitud mínima
      const filtered = combined.filter(row => row.similarity >= minSimilarity);
      console.log(`  ✂️ Después de filtrar por similitud >= ${minSimilarity}: ${filtered.length} documentos`);
      
      return filtered;
    } catch (error) {
      console.error('❌ Error buscando documentos:', error);
      console.error('❌ Detalles del error:', error.message);
      console.error('❌ Stack:', error.stack);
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
	  console.log(answer);
      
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
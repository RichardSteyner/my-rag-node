// =====================================
// server.js - Servidor Express con endpoints
// =====================================
import express from 'express';
import multer from 'multer';
import { RAGService } from './rag-service.js';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

// Configurar multer para subida de archivos
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = './uploads';
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir);
    }
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, uniqueSuffix + '-' + file.originalname);
  }
});

const upload = multer({ 
  storage: storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB máximo
  fileFilter: (req, file, cb) => {
    const allowedTypes = [
      'text/plain',
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    ];
    
    if (allowedTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Tipo de archivo no permitido. Use: .txt, .pdf, .docx'));
    }
  }
});

app.use(express.json());

// Middleware para logs
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} - ${req.method} ${req.path}`);
  next();
});

// ===== ENDPOINTS =====

// 1. Health check
app.get('/health', (req, res) => {
  res.json({ 
    status: 'OK', 
    provider: process.env.AI_PROVIDER || 'openai',
    timestamp: new Date().toISOString() 
  });
});

// 2. Subir archivo
app.post('/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No se proporcionó ningún archivo' });
    }

    const metadata = {
      original_name: req.file.originalname,
      uploaded_at: new Date().toISOString(),
      ...req.body // Metadata adicional del usuario
    };

    const rag = new RAGService();
    const documentIds = await rag.ingestFile(
      req.file.path,
      req.file.mimetype,
      metadata
    );
    await rag.close();

    // Limpiar archivo temporal
    fs.unlinkSync(req.file.path);

    res.json({
      success: true,
      message: 'Archivo procesado correctamente',
      document_ids: documentIds,
      chunks_created: documentIds.length,
      metadata
    });
  } catch (error) {
    console.error('Error en /upload:', error);
    res.status(500).json({ 
      error: 'Error procesando archivo', 
      details: error.message 
    });
  }
});

// 3. Hacer pregunta (RAG query)
app.post('/query', async (req, res) => {
  try {
    const { question, context_limit } = req.body;

    if (!question) {
      return res.status(400).json({ error: 'Se requiere el campo "question"' });
    }

    const rag = new RAGService();
    const result = await rag.query(question, context_limit || 3);
    await rag.close();

    res.json({
      success: true,
      ...result
    });
  } catch (error) {
    console.error('Error en /query:', error);
    res.status(500).json({ 
      error: 'Error procesando consulta', 
      details: error.message 
    });
  }
});

// 4. Listar documentos
app.get('/documents', async (req, res) => {
  try {
    const rag = new RAGService();
    const documents = await rag.listDocuments();
    await rag.close();

    res.json({
      success: true,
      count: documents.length,
      documents
    });
  } catch (error) {
    console.error('Error en /documents:', error);
    res.status(500).json({ 
      error: 'Error listando documentos', 
      details: error.message 
    });
  }
});

// 5. Buscar documentos similares
app.post('/search', async (req, res) => {
  try {
    const { query, limit } = req.body;

    if (!query) {
      return res.status(400).json({ error: 'Se requiere el campo "query"' });
    }

    const rag = new RAGService();
    const results = await rag.searchSimilarDocuments(query, limit || 5);
    await rag.close();

    res.json({
      success: true,
      count: results.length,
      results
    });
  } catch (error) {
    console.error('Error en /search:', error);
    res.status(500).json({ 
      error: 'Error en búsqueda', 
      details: error.message 
    });
  }
});

// 6. Ver similitud real de un query sin filtros (DEBUG)
app.post('/debug/similarity', async (req, res) => {
  try {
    const { query } = req.body;
    
    if (!query) {
      return res.status(400).json({ error: 'Se requiere el campo "query"' });
    }

    const rag = new RAGService();
    
    // Generar embedding del query
    const queryEmbedding = await rag.generateEmbedding(query);
    const vectorString = `[${queryEmbedding.join(',')}]`;
    
    const client = await rag.pool.connect();
    
    // Obtener TODOS los documentos con su similitud
    const result = await client.query(
      `SELECT 
        id,
        LEFT(content, 200) as preview,
        metadata,
        1 - (embedding <=> $1::vector) as similarity
       FROM documents
       WHERE embedding IS NOT NULL
       ORDER BY similarity DESC`,
      [vectorString]
    );
    
    client.release();
    await rag.close();

    res.json({
      success: true,
      query: query,
      total_documents: result.rows.length,
      results: result.rows.map((row, idx) => ({
        rank: idx + 1,
        id: row.id,
        similarity: row.similarity,
        similarity_percent: `${(row.similarity * 100).toFixed(2)}%`,
        preview: row.preview,
        metadata: row.metadata
      }))
    });
  } catch (error) {
    console.error('Error en /debug/similarity:', error);
    res.status(500).json({ 
      error: 'Error calculando similitud', 
      details: error.message 
    });
  }
});

// Manejo de errores
app.use((error, req, res, next) => {
  console.error('Error global:', error);
  res.status(500).json({ 
    error: 'Error interno del servidor', 
    details: error.message 
  });
});

// Iniciar servidor
app.listen(PORT, () => {
  console.log(`
╔════════════════════════════════════════════╗
║   🚀 Servidor RAG iniciado                 ║
║   📡 Puerto: ${PORT}                          ║
║   🤖 Proveedor: ${process.env.AI_PROVIDER || 'openai'}              ║
╚════════════════════════════════════════════╝

Endpoints disponibles:
  GET  /health          - Estado del servidor
  POST /upload          - Subir archivo (.txt, .pdf, .docx)
  POST /query           - Hacer pregunta al RAG
  GET  /documents       - Listar documentos
  POST /search          - Buscar documentos similares
  `);
});

# RAG System (PostgreSQL + pgvector)

Proyecto RAG modular usando PostgreSQL (pgvector) y múltiples proveedores de IA.

## Archivos principales

- `.env` - Variables de entorno (DATABASE_URL, API keys, AI_PROVIDER, PORT).
- `setup-db.js` - Script que crea la extensión vector, la tabla `documents` y el índice ivfflat.
- `ai-providers.js` - Implementaciones para OpenAI, Anthropic (Claude) y Google Gemini.
- `file-parser.js` - Parsers para `.txt`, `.pdf`, `.docx`.
- `rag-service.js` - Lógica de ingestión, búsqueda y consulta RAG (guarda embeddings en columna `vector`).
- `server.js` - Servidor Express con endpoints para subir archivos y hacer consultas.

## Requisitos

- Node.js 18+ (recomendado)
- PostgreSQL con la extensión `pgvector` instalada y accesible desde `DATABASE_URL`.
- Claves de API para el proveedor(s) que vayas a usar.

## Variables de entorno (.env)

Ejemplo mínimo:

```properties
DATABASE_URL=postgresql://user:password@host:5432/dbname?sslmode=require
OPENAI_API_KEY=sk-...
AI_PROVIDER=openai
PORT=3000
```

Asegúrate de ajustar `AI_PROVIDER` a `openai`, `claude` o `gemini` según lo que quieras usar.

## Inicializar la base de datos

Instala dependencias y ejecuta el script de setup para crear la tabla e índice:

```powershell
npm install
npm run setup
```

Nota: `setup-db.js` crea la extensión `vector` y la tabla `documents`. La columna `embedding` se crea como `vector(1536)`.

## Ejecutar el servidor

```powershell
npm run server
```

Endpoints relevantes:

- GET `/health` — ver estado y proveedor activo.
- POST `/upload` — subir archivo (form-data, campo `file`). Soporta `.txt`, `.pdf`, `.docx`.
- POST `/query` — enviar JSON { question: string, context_limit?: number }.
- GET `/documents` — listar documentos almacenados.
- POST `/search` — buscar documentos similares con JSON { query: string, limit?: number }.

## Cómo funcionan los embeddings

- El servicio genera embeddings usando el proveedor configurado (OpenAI por defecto).
- Para almacenar los embeddings en PostgreSQL con `pgvector`, convertimos el array de números en una cadena con formato `[v1,v2,...]` y la insertamos con `... $3::vector`.
- En las búsquedas, se convierten los embeddings de la consulta al mismo formato y se utiliza la operación `<=>` para distancia, y `1 - (embedding <=> query)` para obtener una medida de similitud.

## Notas y recomendaciones

- Verifica que la dimensión del vector que genera tu proveedor coincide con `vector(1536)` usado en `setup-db.js`. Si usas otro modelo de embeddings, ajusta la dimensión en la definición de tabla.
- Si la inserción falla por formato del vector, revisa la versión de `pg` y la configuración del driver para soportar `pgvector`. En algunos entornos es necesario usar `pgvector` como extensión y/o adaptar la forma de pasar parámetros.
- Para pruebas rápidas, usa OpenAI con un modelo de embeddings compatible (p. ej. text-embedding-3-small) y prueba con pequeños archivos `.txt`.

## Siguientes pasos posibles

- Añadir pruebas unitarias (Jest) y mocks para los proveedores.
- Mejorar chunking (por caracteres o por oraciones) para chunks más naturales.
- Añadir control de versiones y metadatos más detallados para los documentos.

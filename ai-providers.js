// =====================================
// ai-providers.js - Proveedores de IA
// =====================================
import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenAI } from '@google/genai';
import dotenv from 'dotenv';

dotenv.config();

export class AIProviderFactory {
  static createProvider(providerName) {
    switch (providerName.toLowerCase()) {
      case 'openai':
        return new OpenAIProvider();
      case 'claude':
        return new ClaudeProvider();
      case 'gemini':
        return new GeminiProvider();
      default:
        throw new Error(`Proveedor no soportado: ${providerName}`);
    }
  }
}

class OpenAIProvider {
  constructor() {
    this.client = new OpenAI({
      apiKey: process.env.OPENAI_API_KEY
    });
    this.name = 'OpenAI';
  }

  async generateEmbedding(text) {
    const response = await this.client.embeddings.create({
      model: "text-embedding-3-small",
      input: text
    });
    return response.data[0].embedding;
  }

  async generateResponse(systemPrompt, userPrompt) {
    const completion = await this.client.chat.completions.create({
      model: "gpt-4",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt }
      ],
      temperature: 0.3
    });
    return completion.choices[0].message.content;
  }
}

class ClaudeProvider {
  constructor() {
    this.client = new Anthropic({
      apiKey: process.env.ANTHROPIC_API_KEY
    });
    this.openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    this.name = 'Claude';
  }

  async generateEmbedding(text) {
    // Claude no tiene API de embeddings, usamos OpenAI para esto
    const response = await this.openai.embeddings.create({
      model: "text-embedding-3-small",
      input: text
    });
    return response.data[0].embedding;
  }

  async generateResponse(systemPrompt, userPrompt) {
    const message = await this.client.messages.create({
      model: "claude-sonnet-4-20250514",
      max_tokens: 4096,
      system: systemPrompt,
      messages: [
        { role: "user", content: userPrompt }
      ]
    });
    return message.content[0].text;
  }
}

class GeminiProvider {
  constructor() {
    this.client = new GoogleGenAI(process.env.GOOGLE_API_KEY);
    this.openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    this.name = 'Gemini';
  }

  async generateEmbedding(text) {
    // Gemini usa su propio modelo de embeddings
    const result = await this.client.models.embedContent({
        model: 'gemini-embedding-001',
        contents: [text],
		config: {
			outputDimensionality: 1536
		}
    });
	console.log(result.embeddings[0].values.length);
    return result.embeddings[0].values;
  }

  async generateResponse(systemPrompt, userPrompt) {
    const model = this.client.getGenerativeModel({ 
      model: "gemini-1.5-pro",
      systemInstruction: systemPrompt
    });
    
    const result = await model.generateContent(userPrompt);
    return result.response.text();
  }
}

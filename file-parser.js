// =====================================
// file-parser.js - Parsers de archivos
// =====================================
import fs from 'fs';
import pdfParse from 'pdf-parse';
import mammoth from 'mammoth';

export class FileParser {
  static async parseFile(filePath, mimeType) {
    switch (mimeType) {
      case 'text/plain':
        return this.parseText(filePath);
      case 'application/pdf':
        return this.parsePDF(filePath);
      case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
        return this.parseDOCX(filePath);
      default:
        throw new Error(`Tipo de archivo no soportado: ${mimeType}`);
    }
  }

  static async parseText(filePath) {
    return fs.readFileSync(filePath, 'utf-8');
  }

  static async parsePDF(filePath) {
    const dataBuffer = fs.readFileSync(filePath);
    const pdfData = await pdfParse(dataBuffer);
    return pdfData.text;
  }

  static async parseDOCX(filePath) {
    const result = await mammoth.extractRawText({ path: filePath });
    return result.value;
  }
}

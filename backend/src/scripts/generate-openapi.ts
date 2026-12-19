import { generateOpenApiDocument } from '../openapi';
import * as fs from 'fs';
import * as path from 'path';

const doc = generateOpenApiDocument();
const outputPath = path.join(__dirname, '../../openapi.json');
fs.writeFileSync(outputPath, JSON.stringify(doc, null, 2) + '\n');
console.log('✓ OpenAPI JSON regenerated');
